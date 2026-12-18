"""P2 / R1 opt-in local experiment. Not imported by the hall or the main server."""
import asyncio
import importlib.util
import json
import math
import os
import re
import socket
import subprocess
import sys
from pathlib import Path

import httpx
from fastapi.responses import JSONResponse

HERE = Path(__file__).resolve().parent
ENGINE = HERE.parents[2]
ROOT = ENGINE.parents[1]
BASE = ENGINE / 'agent-core'
sys.path[:0] = [str(ROOT), str(BASE / 'scenes/real')]
spec = importlib.util.spec_from_file_location('isolated_helpers', ENGINE / 'ancient-card/frontier/real/bridge.py')
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
shared = helpers.shared
PORT = 19363
MODEL = shared.MODEL
DATA = Path('C:/tmp/mm-rpg-managed-phase2-r1/gemini-v1').resolve()
SLOTS = {None: ['A1'], 'A1': ['A2', 'B1'], 'A2': ['B1'], 'B1': ['B2', 'C1'], 'B2': ['C1'], 'C1': []}
API = '/api/rpg/v1/'
TEXT = 'published-hall-v1'
TOOLS = 'core-query-r3'


def load(path):
    return json.loads(path.read_text(encoding='utf8'))


def save_once(path, obj):
    with path.open('x', encoding='utf8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def check_quote(ep):
    p = ep['pricing']
    require(ep['tag'] == 'google-ai-studio' and ep['service_tier'] is None and ep['status'] == 0, 'endpoint')
    require(0 < float(p['prompt']) <= .00000075 and 0 < float(p['completion']) <= .00000375, 'price')
    require(0 <= float(p['internal_reasoning']) <= .00000375 and float(p.get('request', 0)) == 0, 'extra price')
    require(float(p.get('input_cache_write', 0)) <= .00000075, 'cache price')


class Trial(helpers.Review):
    # Only the isolated credential wrapper and Windows DPAPI storage are inherited.
    root = DATA

    def register(self, app, stable, run, mode):
        self.run = run
        self.slot = None
        self.cost = 0
        self.active = False
        self.used = False
        self.token = os.environ['RPG_S2S_TOKEN']
        self.case = run.name.split('-')[1]
        protocol = shared.load_protocol('p2r1_protocol', BASE / 'scenes/real/protocol.py')

        class Native(protocol.Protocol):
            @staticmethod
            def validate_wire(data):
                if data['kind'] == 'sse':
                    (run / (self.slot + '-tool-stream.sse')).write_bytes(data['sse'].encode())
                r = subprocess.run(['node', str(HERE / 'wire.mjs')], input=json.dumps(data),
                                   capture_output=True, encoding='utf8', timeout=30, env=child_env())
                if r.returncode:
                    raise ValueError('managed_wire_invalid')
                return json.loads(r.stdout)

        protocol.register(app, stable, Native())
        base_kwargs = stable.transport.client_kwargs

        async def capture(req):
            if req.method != 'POST':
                return
            k = self.slot
            require(self.active and not self.used and k in SLOTS, 'dispatch locked')
            self.used = True
            expected = load(run / (k + '-request.json'))
            body = json.loads(req.content)
            require(req.url.path == '/api/v1/chat/completions' and req.headers['host'] == 'openrouter.ai'
                    and req.extensions['sni_hostname'] == 'openrouter.ai', 'egress binding')
            provider = body['provider']
            require(body['model'] == MODEL and provider['only'] == ['google-ai-studio']
                    and provider.get('order', provider['only']) == provider['only']
                    and provider['allow_fallbacks'] is False, 'provider binding')
            require(body.get('service_tier') in (None, 'default') and not body.get('models')
                    and not body.get('plugins') and not body.get('transforms'), 'route options')
            require(body['messages'] == expected['messages'] and body.get('tools', []) == expected.get('tools', [])
                    and body.get('tool_choice', 'none') == expected.get('tool_choice', 'none'), 'exact frozen inputs')
            require(all(body.get(key) == value for key, value in expected['parameters'].items()), 'parameters')
            limit = 16384 if k == 'C1' else 8192
            bound = math.ceil((len(req.content) + 1024) * .75) + math.ceil(limit * 3.75)
            require(body['max_tokens'] == limit and bound <= (100000 if k == 'C1' else 50000)
                    and self.cost + bound <= 300000, 'request budget')
            self.cost += bound
            save_once(run / (k + '-bound.json'), dict(bytes=len(req.content), maxTokens=limit,
                                                       reservedMicros=bound, totalReservedMicros=self.cost))
            save_once(run / (k + '-upstream.json'), body)

        def checked_kwargs():
            kwargs = base_kwargs()
            hooks = dict(kwargs.get('event_hooks') or {})
            hooks['request'] = [*hooks.get('request', []), capture]
            return {**kwargs, 'event_hooks': hooks}

        stable.transport.client_kwargs = checked_kwargs

        @app.middleware('http')
        async def restrict(request, next_handler):
            if request.headers.get('authorization') != 'Bearer ' + self.token:
                return JSONResponse({'error': 'denied'}, status_code=403)
            if request.method == 'GET' and request.url.path == API + 'models':
                return await next_handler(request)
            if request.method == 'POST' and request.url.path == '/task/stop':
                return await next_handler(request)
            k = request.headers.get('x-trial-slot')
            if (request.method != 'POST' or self.active or k not in SLOTS[self.slot]
                    or request.url.path != API + ('' if k == 'C1' else 'scene/') + 'chat/completions'
                    or request.query_params.get('profile') != (TEXT if k == 'C1' else TOOLS)):
                return JSONResponse({'error': 'outside_trial'}, status_code=409)
            self.active = True
            self.used = False
            self.slot = k
            try:
                if json.loads(await request.body()) != load(run / (k + '-request.json')):
                    return JSONResponse({'error': 'request_changed'}, status_code=409)
                try:
                    quote = await shared.preflight(run) if mode == 'real' else load(run / 'preflight.json')['endpoint']
                    check_quote(quote)
                    save_once(run / (k + '-quote.json'), quote)
                except Exception as error:
                    return JSONResponse({'error': 'no_certified_price', 'type': type(error).__name__}, status_code=409)
                return await next_handler(request)
            finally:
                self.active = False

        @app.on_event('startup')
        async def startup():
            self.job = asyncio.create_task(self.run_client())

    async def run_client(self):
        # The local token travels once over a private pipe. No secret in command lines.
        try:
            proc = await asyncio.create_subprocess_exec('node', str(HERE / 'run.mjs'), self.run.name,
                                                        stdin=asyncio.subprocess.PIPE, env=child_env())
            await proc.communicate(self.token.encode())
            self.code = proc.returncode
        finally:
            async with httpx.AsyncClient(trust_env=False, follow_redirects=False) as client:
                await client.post(f'http://127.0.0.1:{PORT}/task/stop', headers={'Authorization': 'Bearer ' + self.token})

    async def mock_response(self, req):
        p = json.loads(req.content)
        k = self.slot
        if k == 'C1':
            delta = {'content': load(self.run / 'mock-story.json')['raw']}
        elif self.case == 'direct' and k == 'A1':
            delta = {'content': '你垫了订钱，但物主并未授权代领，请先取得委托。'}
        else:
            if k[1] == '1' and self.case == 'query':
                name, args = 'query_local_state', {'section': 'actions'}
            else:
                if k[1] == '2':
                    before, tool = p['messages'][-2:]
                    require(before['tool_calls'][0]['extra_content']['google']['thought_signature'] == 'opaque-test', 'signature')
                    require(before['tool_calls'][0]['id'] == tool['tool_call_id'] and
                            json.loads(tool['content'])['section'] == 'actions', 'result pairing')
                name = 'prepare_action'
                args = dict(actionId='collect', targetId='second') if k[0] == 'A' else dict(actionId='pay', targetId='first')
            delta = {'tool_calls': [dict(index=0, id='mock-' + k, type='function',
                                        function={'name': name, 'arguments': json.dumps(args)},
                                        extra_content={'google': {'thought_signature': 'opaque-test'}})]}
        frames = [{'model': MODEL, 'choices': [{'index': 0, 'delta': delta,
                   'finish_reason': 'tool_calls' if 'tool_calls' in delta else 'stop'}]},
                  {'choices': [], 'usage': {'prompt_tokens': 200, 'completion_tokens': 30, 'total_tokens': 230, 'cost': .0002625}}]
        sse = ''.join('data: ' + json.dumps(f, ensure_ascii=False) + '\n\n' for f in frames) + 'data: [DONE]\n\n'
        return httpx.Response(200, content=sse.encode(), headers={'content-type': 'text/event-stream'})


def child_env():
    return {k: v for k, v in os.environ.items() if k.upper() in (
        'PATH', 'SYSTEMROOT', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'HOMEDRIVE', 'HOMEPATH', 'COMSPEC', 'PATHEXT')}


def main():
    require(__debug__ and len(sys.argv) in (2, 4), 'explicit test mode required')
    name = sys.argv[1]
    require(re.fullmatch(r'mock-(query|direct)-[0-9]{2}|real-live-01', name), 'trial scope')
    mode = name.split('-')[0]
    run = DATA / name
    require(not run.exists(), 'refusing to replay an existing run')
    if mode == 'real':
        require(len(sys.argv) == 4, 'two complete mock runs required')
        for case, mock, count in zip(('query', 'direct'), sys.argv[2:], (5, 3)):
            require(re.fullmatch(f'mock-{case}-[0-9]{{2}}', mock), 'mock name')
            outcome = load(DATA / mock / 'result.json')
            cleanup = load(DATA / mock / 'cleanup.json')
            require(outcome['passed'] and outcome['mode'] == 'mock' and len(outcome['calls']) == count
                    and len(load(DATA / mock / 'dispatch-audit.json')) == count and cleanup['credentialDirectoryRemoved']
                    and cleanup['localTokenRemoved'], 'mock verification required')
    with socket.socket() as test:
        test.bind(('127.0.0.1', PORT))
    trial = Trial()
    data = helpers.snapshot(mode)
    trial.envelope = tuple(x.encode() for x in data.pop('envelope'))
    shared.serve(run, mode, data, PORT, experiment=trial)
    raise SystemExit(getattr(trial, 'code', 1))


if __name__ == '__main__':
    main()
