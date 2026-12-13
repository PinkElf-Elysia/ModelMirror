"""Final-delivery guidance and proof boundaries; synthetic artifacts only."""
from copy import deepcopy
import json

import pytest
from jsonschema import Draft202012Validator

from server.meta_agent.generation_harness import prepare_generation_prompt
from server.meta_agent.generation_recipe import parse_generation_recipe
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.meta_agent.node_adapters import TASK_DELIVERY_CONTEXT_FIELD, source_role_prompt
from server.tests.test_meta_planner_entry_repair_consistency import compile_pair
from server.tests.test_meta_planner_generation_harness import ready
from server.tests.test_meta_planner_joint_semantics import make_service, versioned
from server.tests.test_meta_planner_planning_consistency import offline_only
from server.tests.test_meta_planner_task_graph_contract import _context, _plan
from server.workflow_native.control_data import select_output_v2


def delivery_case(refs=('inspect', 'advise')):
    request, snapshot = _context()
    request.goal = '核对合成检查表，列出缺项及原句编号，再给补办建议；最终保留检查清单和建议。仅设计草稿。'
    first, last = refs
    plan = versioned(_plan([(first, []), (last, [first])]))
    plan.summary = request.goal
    plan.assumptions = ['最终以检查清单和补办建议两节展示。']
    plan.tasks[0].output_contract = '检查清单及原句编号'
    plan.tasks[1].output_contract = '仅补办建议'
    recipe = parse_generation_recipe({
        'generation_protocol_version': 1, 'name': '合成交付保留核对',
        'nodes': [
            {'ref': first, 'kind': 'workflow_agent', 'title': '核对材料', 'task_ids': [first], 'inputs': None,
             'config': {'role_prompt': '逐项形成检查清单并附原句编号。', 'task_input': '{{input.user_input}}'}},
            {'ref': last, 'kind': 'workflow_agent', 'title': '形成建议', 'task_ids': [last], 'inputs': None,
             'config': {'role_prompt': '读取检查清单，只返回补办建议。', 'task_input': '{{' + first + '.result}}'}},
        ],
        'control_flow': [{'type': 'node', 'node_ref': ref} for ref in refs],
        'final_output': {'sources': [{'node_ref': last, 'port': 'result'}]},
    })
    return recipe, plan, request, snapshot


def stage_prompt(stage, recipe, plan, request, snapshot):
    if stage == 'task_plan':
        return MetaPlannerV2Service._plan_prompt(request, snapshot)
    if stage == 'task_plan_v1':
        return MetaPlannerV2Service._plan_repair_prompt(request, snapshot, json.dumps(ready(plan)), ['synthetic'])
    if stage == 'recipe':
        return MetaPlannerV2Service._recipe_prompt(request, plan, snapshot, None)
    method = {'recipe_repair': '_recipe_repair_prompt', 'edits': '_recipe_edit_prompt', 'joint': '_joint_repair_prompt'}[stage]
    return getattr(MetaPlannerV2Service, method)(request, plan, snapshot, None,
        recipe=recipe, issues=[], recipe_diagnostics={})


@pytest.mark.parametrize('refs', [('inspect', 'advise'), ('review_source', 'deliver')])
@pytest.mark.parametrize('final_text', ['ONLY_RECOMMENDATIONS', 'EVIDENCE_ANCHOR\nONLY_RECOMMENDATIONS'])
def test_engineering_validity_does_not_prove_content_or_ui_delivery(refs, final_text):
    recipe, plan, request, snapshot = delivery_case(refs)
    frozen = recipe.model_dump_json(), plan.model_dump_json()
    result = compile_pair(recipe, plan, request, snapshot)
    assert result[2]['valid'], result[3]
    nodes = result[1]['draft']['workflow']['nodes']
    first = next(n['data'] for n in nodes if n['data'].get('plannerRef') == refs[0])
    last = next(n['data'] for n in nodes if n['data'].get('plannerRef') == refs[1])
    output = next(n['data'] for n in nodes if n['type'] == 'output')
    assert source_role_prompt(last) == recipe.nodes[-1].config['role_prompt']
    assert plan.tasks[-1].output_contract in last[TASK_DELIVERY_CONTEXT_FIELD]
    assert first['outputVariable'] in last['taskInput']
    _, selected, _ = select_output_v2(output, {
        first['outputVariable']: 'EVIDENCE_ANCHOR', last['outputVariable']: final_text})
    assert selected == final_text
    assert ('EVIDENCE_ANCHOR' in selected) is ('EVIDENCE_ANCHOR' in final_text)
    assert frozen == (recipe.model_dump_json(), plan.model_dump_json())


@pytest.mark.parametrize('stage', ['task_plan', 'task_plan_v1', 'recipe', 'recipe_repair', 'edits', 'joint'])
def test_final_delivery_rules_survive_every_generation_and_repair_stage(stage):
    recipe, plan, request, snapshot = delivery_case()
    before = (request.model_dump_json(), plan.model_dump_json(), recipe.model_dump_json())
    prompt = stage_prompt(stage, recipe, plan, request, snapshot)
    assert 'final_delivery_contract' not in json.loads(prompt)  # Legacy projection is unchanged.
    _, prepared = prepare_generation_prompt(stage, '', prompt, request, snapshot)
    payload = json.loads(prepared)
    contract = payload['final_delivery_contract']
    assert contract['authority'] == 'generation_guidance_only'
    assert contract['automatic_content_verification'] is False
    assert 'output_contract' in contract['planning_rule'] and 'acceptance' in contract['planning_rule']
    assert '读取' in contract['evidence_rule'] and '交付' in contract['evidence_rule']
    assert '内部' in contract['scope_rule'] and '实际到达' in contract['scope_rule']
    assert '不能' in contract['proof_boundary']
    assert len(json.dumps(contract, ensure_ascii=False)) < 1800
    assert before == (request.model_dump_json(), plan.model_dump_json(), recipe.model_dump_json())


def test_planning_schema_annotations_preserve_validation_and_do_not_add_model_fields():
    from server.meta_agent.generation_harness import _DECISION
    recipe, plan, request, snapshot = delivery_case()
    _, prepared = prepare_generation_prompt('task_plan', '', stage_prompt('task_plan', recipe, plan, request, snapshot), request, snapshot)
    schema = json.loads(prepared)['required_schema']
    fields = schema['$defs']['AssessedTask']['properties']
    original = _DECISION.json_schema()['$defs']['AssessedTask']['properties']
    assert fields['output_contract']['description'] == json.loads(prepared)['final_delivery_contract']['planning_rule']
    assert fields['acceptance']['description'] == json.loads(prepared)['final_delivery_contract']['evidence_rule']
    def validation_shape(value):
        if isinstance(value, dict):
            return {key: validation_shape(item) for key, item in value.items() if key not in ('title', 'description')}
        if isinstance(value, list):
            return [validation_shape(item) for item in value]
        return value
    assert validation_shape(fields) == validation_shape(original)
    valid = ready(plan)
    assert not list(Draft202012Validator(schema).iter_errors(valid))
    for field in ('output_contract', 'acceptance'):
        invalid = deepcopy(valid)
        invalid['plan']['tasks'][-1][field] = 'x' * (fields[field]['maxLength'] + 1)
        assert list(Draft202012Validator(schema).iter_errors(invalid))


def test_stop_only_projection_does_not_encourage_constructing_a_delivery_plan():
    recipe, plan, request, snapshot = delivery_case()
    payload = json.loads(stage_prompt('task_plan', recipe, plan, request, snapshot))
    payload['stop_only'] = True
    _, prepared = prepare_generation_prompt('task_plan', '', json.dumps(payload), request, snapshot)
    body = json.loads(prepared)
    assert 'ReadyDecision' not in body['required_schema']['$defs']
    assert 'final_delivery_contract' not in body


@pytest.mark.asyncio
async def test_two_mock_calls_still_report_intent_unverified_not_semantic_acceptance(tmp_path):
    recipe, plan, request, snapshot = delivery_case()
    calls = []
    async def completion(model, system, prompt, temperature, limit):
        calls.append(json.loads(prompt))
        assert model == request.planner_model_id and len(calls) <= 3
        assert calls[-1]['final_delivery_contract']['automatic_content_verification'] is False
        return json.dumps(ready(plan), ensure_ascii=False) if len(calls) == 1 else recipe.model_dump_json()
    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(request, snapshot)
    proposal = authoring.proposal_store.require(result.proposal_id)
    report = proposal.payload['meta_planner_report']
    assert result.validation['valid'] and len(calls) == 2
    assert 'user_intent' in report['generation_diagnostics'][-1]['planning_consistency']['not_evaluated']
    assert report['repair_used'] is False and proposal.status == 'pending' and proposal.revision == 1
    assert authoring.xpert_store.list_xperts() == []


@pytest.mark.parametrize('refs', [('inspect', 'advise'), ('scan', 'deliver')])
def test_fixed_delivery_contract_reaches_compiled_prompt_without_rewriting_recipe(refs):
    recipe, plan, request, snapshot = delivery_case(refs)
    plan.tasks[-1].output_contract = '返回完整检查清单、原句编号和补办建议。'
    plan.tasks[-1].acceptance = '每项建议对应具体缺项；无缺项时明确说明。'
    frozen = recipe.model_dump_json(), plan.model_dump_json()
    result = compile_pair(recipe, plan, request, snapshot)
    assert result[2]['valid'], result[3]
    agents = {node['data']['plannerRef']: node['data']
              for node in result[1]['draft']['workflow']['nodes'] if node['type'] == 'workflow_agent'}
    assert plan.tasks[-1].output_contract in agents[refs[-1]]['rolePrompt']
    for task in plan.tasks:
        prompt = agents[task.task_id]['rolePrompt']
        assert task.output_contract in prompt
        if task.acceptance:
            assert task.acceptance in prompt
    assert agents[refs[-1]]['rolePrompt'].startswith(recipe.nodes[-1].config['role_prompt'])
    assert plan.tasks[-1].output_contract not in agents[refs[0]]['rolePrompt']
    assert recipe.model_dump_json() == frozen[0] and plan.model_dump_json() == frozen[1]


def test_unversioned_plan_keeps_original_prompt_compilation():
    recipe, plan, request, snapshot = delivery_case()
    plan.generation_semantics = None
    result = compile_pair(recipe, plan, request, snapshot)
    assert result[2]['valid'], result[3]
    for node in result[1]['draft']['workflow']['nodes']:
        if node['type'] == 'workflow_agent':
            source = next(item for item in recipe.nodes if item.ref == node['data']['plannerRef'])
            assert node['data']['rolePrompt'] == source.config['role_prompt']
            assert 'plannerTaskDeliveryContextV1' not in node['data']


def _agent_data(candidate, ref='advise'):
    return next(node['data'] for node in candidate['draft']['workflow']['nodes']
                if node['data'].get('plannerRef') == ref)


def _delivery_requirements(data):
    return json.JSONDecoder().raw_decode(data[TASK_DELIVERY_CONTEXT_FIELD].split('\n', 3)[3])[0]


@pytest.mark.parametrize('field', ['output_contract', 'acceptance'])
@pytest.mark.parametrize('literal', ['{{user_input}}', '{{inspect.result}}', 'a\\b\n"合成文字"'])
def test_task_requirement_literals_never_create_template_or_data_sources(field, literal):
    from server.main import render_workflow_template
    recipe, plan, request, snapshot = delivery_case()
    setattr(plan.tasks[-1], field, literal)
    result = compile_pair(recipe, plan, request, snapshot)
    assert result[2]['valid'], result[3]
    data = _agent_data(result[1])
    assert _delivery_requirements(data)[0][field] == literal
    rendered = render_workflow_template(data['rolePrompt'], {'user_input': 'UNBOUND_DATA_CANARY'})
    assert 'UNBOUND_DATA_CANARY' not in rendered
    assert rendered == data['rolePrompt']
    assert len(data['plannerInputsV3']) == 1


def test_delivery_round_trip_and_editor_projection_preserve_only_semantic_source():
    from server.meta_agent.graph_ir_v3 import decompile_candidate_to_graph_intent
    from server.meta_agent.meta_planner_v2 import compile_xpert_candidate
    from server.meta_agent.node_adapters import get_planner_node_adapter
    recipe, plan, request, snapshot = delivery_case()
    compiled = compile_pair(recipe, plan, request, snapshot)
    assert compiled[2]['valid'], compiled[3]
    candidate = compiled[1]
    for _ in range(3):
        restored = decompile_candidate_to_graph_intent(candidate)
        for node in restored.nodes:
            if node.kind == 'workflow_agent':
                source = next(item for item in recipe.nodes if item.ref == node.ref)
                assert node.config['role_prompt'] == source.config['role_prompt']
                data = _agent_data(candidate, node.ref)
                config = get_planner_node_adapter(node.kind).authoring_config_from_native(data)
                assert config.role_prompt == source.config['role_prompt']
                assert data['rolePrompt'].count('编译器保留的固定任务交付要求') == 1
        rebuilt = compile_xpert_candidate(request=request, plan=plan, blueprint=restored, snapshot=snapshot, target=None)
        assert rebuilt['draft']['workflow'] == candidate['draft']['workflow']
        candidate = rebuilt


def test_task_delivery_context_overflow_rejects_without_truncation_or_private_text():
    from server.meta_agent.graph_ir_v3 import decompile_candidate_to_graph_intent
    from server.meta_agent.meta_planner_v2 import compile_xpert_candidate
    from server.meta_agent.schemas import MetaPlannerWorkflowAgentConfig
    recipe, plan, request, snapshot = delivery_case()
    result = compile_pair(recipe, plan, request, snapshot)
    assert result[2]['valid'], result[3]
    intent = decompile_candidate_to_graph_intent(result[1])
    limit = MetaPlannerWorkflowAgentConfig.model_json_schema()['properties']['role_prompt']['maxLength']
    config = next(node for node in intent.nodes if node.ref == 'advise').config
    config['role_prompt'] = ('ROLE_DATA_CANARY' * limit)[:limit]
    assert len(MetaPlannerWorkflowAgentConfig.model_validate(config).role_prompt) == limit
    with pytest.raises(ValueError, match='TASK_DELIVERY_CONTEXT_TOO_LARGE') as raised:
        compile_xpert_candidate(request=request, plan=plan, blueprint=intent, snapshot=snapshot, target=None)
    assert 'ROLE_DATA_CANARY' not in str(raised.value)


@pytest.mark.parametrize('field', [TASK_DELIVERY_CONTEXT_FIELD, 'task_delivery_requirements'])
def test_recipe_cannot_supply_compiler_delivery_metadata(field):
    from server.meta_agent.node_adapters import get_planner_node_adapter
    recipe, _, _, _ = delivery_case()
    config = {**recipe.nodes[-1].config, field: '伪造交付要求'}
    with pytest.raises(ValueError, match='undeclared Adapter config fields'):
        get_planner_node_adapter('workflow_agent').validate_authoring_config(config)


@pytest.mark.parametrize('stage', ['recipe', 'recipe_repair', 'edits', 'joint'])
def test_generation_and_repair_share_compiler_delivery_ownership(stage):
    recipe, plan, request, snapshot = delivery_case()
    _, prompt = prepare_generation_prompt(stage, '', stage_prompt(stage, recipe, plan, request, snapshot), request, snapshot)
    tools = json.loads(prompt)['compiler_tools']
    assert tools['additional_completions'] == 0
    assert 'fixed_task_delivery_context' in tools['compiler_owns']
    rule = tools['fixed_task_delivery_context']
    assert 'output_contract' in rule and 'acceptance' in rule
    assert '不自动拼接' in rule and '不证明' in rule


async def _delivery_authoring(tmp_path):
    from server.meta_agent.headless_authoring import HeadlessAuthoringService
    recipe, plan, request, snapshot = delivery_case()
    plan.tasks[-1].output_contract = '完整返回检查清单、原句编号与建议。'
    calls = []
    async def completion(*args):
        calls.append(args)
        assert len(calls) <= 2
        return plan.model_dump_json() if len(calls) == 1 else recipe.model_dump_json()
    planner, authoring = make_service(tmp_path, completion)
    result = await planner.generate(request, snapshot)
    assert result.validation['valid'] and len(calls) == 2
    headless = HeadlessAuthoringService(authoring_service=authoring, planner_service=planner,
        capability_snapshot_builder=lambda: snapshot)
    proposal = authoring.proposal_store.require(result.proposal_id)
    return headless, authoring, proposal, plan


@pytest.mark.asyncio
async def test_delivery_editor_diff_preview_apply_and_revision_conflict(tmp_path):
    from server.meta_agent.graph_patch import GraphPatchApplyRequest, GraphPatchEditorDiffRequest, GraphPatchEnvelopeV1
    from server.meta_agent.headless_authoring import HeadlessAuthoringConflictError
    service, authoring, proposal, plan = await _delivery_authoring(tmp_path)
    before = deepcopy(proposal)
    state = service.proposal_state(proposal.proposal_id)
    candidate = deepcopy(state['candidate'])
    data = _agent_data(candidate)
    data['rolePrompt'] = '按两节呈现。\n' + data['rolePrompt']
    patch = GraphPatchEnvelopeV1.model_validate(service.editor_diff(proposal.proposal_id,
        GraphPatchEditorDiffRequest(proposal_revision=1, definition=candidate['draft']['workflow']))['patch'])
    assert TASK_DELIVERY_CONTEXT_FIELD not in patch.model_dump_json()
    preview = service.preview(proposal.proposal_id, patch)
    assert preview['can_apply'], preview['diagnostics']
    assert authoring.proposal_store.require(proposal.proposal_id) == before
    apply_request = GraphPatchApplyRequest(patch=patch, preview_checksum=preview['preview_checksum'])
    result = service.apply(proposal.proposal_id, apply_request)
    assert result['proposal_revision'] == 2
    current = service.proposal_state(proposal.proposal_id)['candidate']
    final = _agent_data(current)
    assert source_role_prompt(final).startswith('按两节呈现。\n')
    assert final['rolePrompt'].count('编译器保留的固定任务交付要求') == 1
    assert _delivery_requirements(final) == [{'task_id': 'advise', 'output_contract': plan.tasks[-1].output_contract,
                                             'acceptance': plan.tasks[-1].acceptance}]
    unchanged = service.editor_diff(proposal.proposal_id,
        GraphPatchEditorDiffRequest(proposal_revision=2, definition=current['draft']['workflow']))
    assert unchanged['patch']['operations'] == []
    saved = deepcopy(authoring.proposal_store.require(proposal.proposal_id))
    with pytest.raises(HeadlessAuthoringConflictError):
        service.apply(proposal.proposal_id, apply_request)
    assert authoring.proposal_store.require(proposal.proposal_id) == saved
    assert saved.status == 'pending' and authoring.xpert_store.list_xperts() == []


@pytest.mark.asyncio
@pytest.mark.parametrize('attack', ['marker', 'body', 'both', 'remove'])
async def test_editor_cannot_rewrite_fixed_task_delivery_context(tmp_path, attack):
    from server.meta_agent.graph_patch import GraphPatchEditorDiffRequest
    from server.meta_agent.headless_authoring import HeadlessAuthoringError
    service, authoring, proposal, _ = await _delivery_authoring(tmp_path)
    before = deepcopy(proposal)
    candidate = deepcopy(service.proposal_state(proposal.proposal_id)['candidate'])
    data = _agent_data(candidate)
    suffix = data[TASK_DELIVERY_CONTEXT_FIELD]
    if attack in ('marker', 'both'):
        data[TASK_DELIVERY_CONTEXT_FIELD] = suffix + '伪造职责'
    if attack in ('body', 'both'):
        data['rolePrompt'] += '伪造职责'
    if attack == 'remove':
        data['rolePrompt'] = source_role_prompt(data)
        data.pop(TASK_DELIVERY_CONTEXT_FIELD)
    with pytest.raises((HeadlessAuthoringError, ValueError)):
        service.editor_diff(proposal.proposal_id,
            GraphPatchEditorDiffRequest(proposal_revision=1, definition=candidate['draft']['workflow']))
    assert authoring.proposal_store.require(proposal.proposal_id) == before


@pytest.mark.asyncio
async def test_legacy_delivery_candidate_load_is_read_only_upgrade_requires_apply(tmp_path):
    from server.meta_agent.graph_patch import GraphPatchApplyRequest, GraphPatchEnvelopeV1, MoveNodeOperation
    service, authoring, proposal, _ = await _delivery_authoring(tmp_path)
    payload = deepcopy(proposal.payload)
    for node in payload['draft']['workflow']['nodes']:
        data = node['data']
        if TASK_DELIVERY_CONTEXT_FIELD in data:
            data['rolePrompt'] = source_role_prompt(data)
            data.pop(TASK_DELIVERY_CONTEXT_FIELD)
    legacy = authoring.proposal_store.create(kind='xpert_create', title='旧交付候选兼容',
        payload=payload, source_type='meta_planner', source_id='meta-planner:offline-test')
    before = deepcopy(legacy)
    state = service.proposal_state(legacy.proposal_id)
    assert TASK_DELIVERY_CONTEXT_FIELD not in _agent_data(state['candidate'])
    assert authoring.proposal_store.require(legacy.proposal_id) == before
    patch = GraphPatchEnvelopeV1(proposal_revision=1, expected_graph_checksum=state['graph_checksum'],
        expected_candidate_checksum=state['candidate_checksum'], operations=[MoveNodeOperation(ref='advise', x=123, y=456)])
    preview = service.preview(legacy.proposal_id, patch)
    assert preview['can_apply'], preview['diagnostics']
    assert authoring.proposal_store.require(legacy.proposal_id) == before
    service.apply(legacy.proposal_id, GraphPatchApplyRequest(patch=patch, preview_checksum=preview['preview_checksum']))
    assert TASK_DELIVERY_CONTEXT_FIELD in _agent_data(service.proposal_state(legacy.proposal_id)['candidate'])
    assert authoring.proposal_store.require(legacy.proposal_id).revision == 2
    assert authoring.xpert_store.list_xperts() == []
