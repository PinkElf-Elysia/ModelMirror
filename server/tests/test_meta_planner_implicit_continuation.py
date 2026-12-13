"""Recipe continuation syntax and bounded joint repair, without a Provider."""
from copy import deepcopy
import json

import pytest

from server.meta_agent.generation_harness import prepare_generation_prompt
from server.meta_agent.generation_recipe import parse_recipe_syntax, recipe_node_contracts
from server.meta_agent.joint_repair import apply_joint_repair, joint_repair_contract
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.tests.test_meta_planner_entry_repair_consistency import compile_pair, entry_case
from server.tests.test_meta_planner_generation_harness import ready
from server.tests.test_meta_planner_joint_semantics import case as branch_case, joint_payload, make_service, versioned
from server.tests.test_meta_planner_planning_consistency import offline_only
from server.tests.test_meta_planner_typed_input_feedback import typed_case


def continuation_case(kind='json_deserialize'):
    recipe, plan, request, snapshot = typed_case()
    plan = versioned(plan)
    raw = recipe.model_dump(mode='json')
    if kind == 'json_serialize':
        raw['nodes'][0].update(kind=kind, config={'format': 'compact'}, inputs=[
            {'port': 'value', 'source_ref': 'input', 'source_port': 'user_input'}])
        raw['nodes'][1]['config']['task_input'] = '{{decode.json}}'
    good = parse_recipe_syntax(raw)
    raw['control_flow'] = [{'type': 'node', 'node_ref': 'decode', 'branches': [
        {'outcome_ref': 'success', 'steps': [raw['control_flow'][1]]}]}]
    return parse_recipe_syntax(raw), good, plan, request, snapshot


def patch_for(base, flow, plan, request, snapshot):
    return {'protocol': 'plan_recipe_repair_v1',
            'base_checksum': joint_repair_contract(plan, base, request, snapshot, target=None)['base_checksum'],
            'alternatives': [], 'operations': [{'op': 'replace_control_flow', 'control_flow': flow}]}


@pytest.mark.parametrize('stage', ['capability_compile', 'plan_recipe_repair_v1'])
def test_single_task_retains_exact_recipe_control_contract(stage):
    base, _, plan, request, snapshot = continuation_case()
    raw = (MetaPlannerV2Service._recipe_prompt(request, plan, snapshot, None)
           if stage == 'capability_compile' else MetaPlannerV2Service._joint_repair_prompt(
               request, plan, snapshot, None, recipe=base, issues=[], recipe_diagnostics={}))
    body = json.loads(prepare_generation_prompt(stage, '', raw, request, snapshot)[1])
    for kind, contract in body['node_contracts'].items():
        projected = contract['recipe_control']
        assert projected == recipe_node_contracts(request, snapshot)[kind]['recipe_control']
        for source, actual in zip(contract['control_contract']['variants'], projected['variants'], strict=True):
            expected = source['outcomes'] if len(source['outcomes']) > 1 else []
            assert actual['branch_outcomes'] == expected
            assert actual['mode'] == ('branches' if expected else 'sequence' if source['outcomes'] else 'terminal')
    assert 'recipe_control' in body['compiler_tools']['control_flow_rule']
    assert 'branches' in body['required_schema']['$defs']['FlowNode']['properties']['branches']['description']
    assert len(plan.tasks) == 1


@pytest.mark.parametrize('kind', ['json_deserialize', 'json_serialize'])
def test_explicit_success_is_rejected_but_equivalent_joint_sequence_is_valid(kind):
    base, good, plan, request, snapshot = continuation_case(kind)
    before = base.model_dump_json(), plan.model_dump_json()
    invalid = compile_pair(base, plan, request, snapshot)
    assert not invalid[2]['valid'] and 'success' in invalid[3][0]
    updated_plan, updated, receipt = apply_joint_repair(plan, base, patch_for(
        base, good.model_dump(mode='json')['control_flow'], plan, request, snapshot), request, snapshot, target=None)
    contract = joint_repair_contract(plan, base, request, snapshot, target=None)
    assert [w['node_ref'] for w in contract['control_flow_repair']['implicit_continuations']] == ['decode']
    result = compile_pair(updated, updated_plan, request, snapshot)
    assert result[2]['valid'] and result[3] == []
    assert updated.nodes == base.nodes and updated_plan == plan
    assert receipt['status'] == 'prepared'
    assert before == (base.model_dump_json(), plan.model_dump_json())


@pytest.mark.parametrize('attack', ['error', 'duplicate_success', 'reorder', 'omit', 'noop'])
def test_continuation_repair_does_not_authorize_other_flow_edits(attack):
    base, good, plan, request, snapshot = continuation_case()
    original = base.model_dump(mode='json')
    flow = good.model_dump(mode='json')['control_flow']
    if attack == 'error':
        original['control_flow'][0]['branches'][0]['outcome_ref'] = 'error'
    elif attack == 'duplicate_success':
        original['control_flow'][0]['branches'].append({'outcome_ref': 'success', 'steps': []})
    elif attack == 'reorder':
        flow.reverse()
    elif attack == 'omit':
        flow.pop()
    else:
        flow = original['control_flow']
    base = parse_recipe_syntax(original)
    before = base.model_dump_json()
    with pytest.raises(ValueError, match='JOINT_REPAIR_'):
        apply_joint_repair(plan, base, patch_for(base, flow, plan, request, snapshot), request, snapshot, target=None)
    assert before == base.model_dump_json()


def test_nested_and_empty_success_wrappers_require_explicit_complete_correction():
    base, good, plan, request, snapshot = continuation_case()
    raw = base.model_dump(mode='json')
    raw['control_flow'][0]['branches'][0]['steps'][0]['branches'] = [{'outcome_ref': 'success', 'steps': []}]
    base = parse_recipe_syntax(raw)
    contract = joint_repair_contract(plan, base, request, snapshot, target=None)
    assert {w['node_ref'] for w in contract['control_flow_repair']['implicit_continuations']} == {'decode', 'describe'}
    partial = deepcopy(raw['control_flow'])
    partial[0]['branches'][0]['steps'][0]['branches'] = []
    with pytest.raises(ValueError, match='JOINT_REPAIR_BUSINESS_FLOW_CHANGED'):
        apply_joint_repair(plan, base, patch_for(base, partial, plan, request, snapshot), request, snapshot, target=None)
    updated_plan, updated, _ = apply_joint_repair(plan, base, patch_for(
        base, good.model_dump(mode='json')['control_flow'], plan, request, snapshot), request, snapshot, target=None)
    assert compile_pair(updated, updated_plan, request, snapshot)[2]['valid']


@pytest.mark.parametrize('mutation', ['correct', 'move_parallel_path', 'drop_parallel'])
def test_agent_continuation_preserves_parallel_placement(mutation):
    good, plan, request, snapshot = entry_case()
    raw = good.model_dump(mode='json')
    for node in raw['nodes']:
        node['config']['task_input'] = node['config']['task_input'].replace('{{input.value}}', '{{input.user_input}}')
    good = parse_recipe_syntax(raw)
    flow = deepcopy(raw['control_flow'])
    raw['control_flow'][0]['paths'][0][0]['branches'] = [{'outcome_ref': 'success', 'steps': []}]
    base = parse_recipe_syntax(raw)
    if mutation == 'move_parallel_path':
        flow[0]['paths'].reverse()
    elif mutation == 'drop_parallel':
        flow = [*flow[0]['paths'][0], *flow[0]['paths'][1], flow[1]]
    patch = patch_for(base, flow, plan, request, snapshot)
    if mutation != 'correct':
        with pytest.raises(ValueError, match='JOINT_REPAIR_BUSINESS_FLOW_CHANGED'):
            apply_joint_repair(plan, base, patch, request, snapshot, target=None)
    else:
        updated_plan, updated, _ = apply_joint_repair(plan, base, patch, request, snapshot, target=None)
        assert compile_pair(updated, updated_plan, request, snapshot)[2]['valid']


@pytest.mark.parametrize('drop_router', [False, True])
def test_continuation_and_task_relation_repair_keep_real_business_branches(drop_router):
    original, plan, request, snapshot = branch_case()
    patch = joint_payload(original, plan, request, snapshot)
    raw = original.model_dump(mode='json')
    raw['control_flow'][0]['branches'][0]['steps'][0]['branches'] = [{'outcome_ref': 'success', 'steps': []}]
    base = parse_recipe_syntax(raw)
    patch['base_checksum'] = joint_repair_contract(plan, base, request, snapshot, target=None)['base_checksum']
    if drop_router:
        patch['operations'][1]['control_flow'] = [
            {'type': 'node', 'node_ref': ref} for ref in ('approved', 'rejected', 'answer', 'other_answer')]
        with pytest.raises(ValueError, match='JOINT_REPAIR_BUSINESS_FLOW_CHANGED'):
            apply_joint_repair(plan, base, patch, request, snapshot, target=None)
    else:
        updated_plan, updated, receipt = apply_joint_repair(plan, base, patch, request, snapshot, target=None)
        result = compile_pair(updated, updated_plan, request, snapshot)
        assert result[2]['valid'] and result[3] == [] and receipt['status'] == 'prepared'


@pytest.mark.parametrize('ref', ['lookup', 'write'])
def test_resource_and_write_wrappers_are_outside_this_repair_scope(ref):
    from server.tests.test_meta_planner_recipe_matrix import guarded_recipe, _plan

    raw, request, snapshot = guarded_recipe()
    plan = versioned(_plan())
    good = parse_recipe_syntax(raw)

    def wrap(items):
        for index, item in enumerate(items):
            if item['node_ref'] == ref:
                item['branches'] = [{'outcome_ref': 'success', 'steps': items[index + 1:]}]
                del items[index + 1:]
                return True
            for branch in item.get('branches', []):
                if wrap(branch['steps']):
                    return True
        return False

    assert wrap(raw['control_flow'])
    base = parse_recipe_syntax(raw)
    contract = joint_repair_contract(plan, base, request, snapshot, target=None)
    assert contract['control_flow_repair']['implicit_continuations'] == []
    with pytest.raises(ValueError, match='JOINT_REPAIR_BUSINESS_FLOW_CHANGED'):
        apply_joint_repair(plan, base, patch_for(base, good.model_dump(mode='json')['control_flow'],
            plan, request, snapshot), request, snapshot, target=None)


def test_recoverable_read_keeps_success_and_error_as_explicit_branches():
    from server.tests.test_meta_planner_recipe_matrix import guarded_recipe

    _, request, snapshot = guarded_recipe(error_output=True)
    contract = recipe_node_contracts(request, snapshot)['data_table_query']['recipe_control']
    by_value = {v['config_value']: v for v in contract['variants']}
    assert by_value['stop']['mode'] == 'sequence' and by_value['stop']['branch_outcomes'] == []
    assert by_value['error_output']['mode'] == 'branches'
    assert by_value['error_output']['branch_outcomes'] == ['success', 'error']


@pytest.mark.parametrize('binding', ['middleware', 'resources'])
def test_bound_node_is_not_an_implicit_continuation_repair_target(binding):
    base, good, plan, request, snapshot = continuation_case()
    raw = base.model_dump(mode='json')
    raw[binding] = ([{'target_ref': 'decode', 'middleware_id': 'system_prompt_injector'}] if binding == 'middleware'
                    else [{'target_ref': 'decode', 'kind': 'knowledge_base', 'resource_id': 'kb-docs'}])
    base = parse_recipe_syntax(raw)
    contract = joint_repair_contract(plan, base, request, snapshot, target=None)
    assert contract['control_flow_repair']['implicit_continuations'] == []
    with pytest.raises(ValueError, match='JOINT_REPAIR_BUSINESS_FLOW_CHANGED'):
        apply_joint_repair(plan, base, patch_for(base, good.model_dump(mode='json')['control_flow'],
            plan, request, snapshot), request, snapshot, target=None)


@pytest.mark.asyncio
@pytest.mark.parametrize('extra_error', [False, True])
async def test_full_three_mock_call_repair_revalidates_without_running_or_publishing(tmp_path, extra_error):
    base, good, plan, request, snapshot = continuation_case()
    calls = []

    async def completion(model, system, prompt, temperature, limit):
        calls.append(json.loads(prompt))
        assert model == request.planner_model_id and len(calls) <= 3
        if len(calls) == 1:
            return json.dumps(ready(plan), ensure_ascii=False)
        if len(calls) == 2:
            return base.model_dump_json()
        body = calls[-1]
        assert 'RECIPE_BRANCH_OUTCOMES_MISMATCH' in {i['code'] for i in body['repair_focus']['issues']}
        assert body['joint_contract']['control_flow_repair']['implicit_continuations']
        patch = patch_for(base, good.model_dump(mode='json')['control_flow'], plan, request, snapshot)
        patch['base_checksum'] = body['joint_contract']['base_checksum']
        if extra_error:
            config = deepcopy(base.nodes[1].config)
            config['task_input'] = '{{decode.value.count}}'
            patch['operations'].append({'op': 'update_node', 'node_ref': 'describe', 'config': config})
        return json.dumps(patch)

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(request, snapshot)
    assert len(calls) == 3 and result.validation['valid'] is not extra_error
    report = authoring.proposal_store.require(result.proposal_id).payload['meta_planner_report']
    assert report['joint_repair']['status'] == ('rejected' if extra_error else 'accepted')
    assert authoring.xpert_store.list_xperts() == []
