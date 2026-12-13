"""Local branch equivalence is not business-intent or delivery verification."""
from copy import deepcopy
import json

import pytest

from server.meta_agent.generation_harness import parse_planning_decision, planning_operations, prepare_generation_prompt
from server.meta_agent.generation_diagnostics import RecipeControlFlowError
from server.meta_agent.generation_recipe import lower_generation_recipe, parse_generation_recipe
from server.meta_agent.joint_repair import apply_joint_repair, joint_repair_contract
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.tests.meta_planner_recipe_fixtures import step
from server.tests.test_meta_planner_business_branch import literal, requirement
from server.tests.test_meta_planner_delivery_retention import delivery_case, stage_prompt
from server.tests.test_meta_planner_entry_repair_consistency import compile_pair
from server.tests.test_meta_planner_generation_harness import ready
from server.tests.test_meta_planner_joint_semantics import make_service, versioned
from server.tests.test_meta_planner_planning_consistency import offline_only
from server.tests.test_meta_planner_task_graph_contract import _plan


def duplicate_case(*, router_kind='condition', distinct_work=False):
    base, plan, request, snapshot = delivery_case()
    request.goal = '核对合成检查材料并提出建议，仅设计草稿。'
    request.max_agents = 4
    raw = base.model_dump(mode='json')
    outcomes = ['matched', 'unmatched'] if router_kind == 'condition' else ['case_1', 'case_2', 'default']
    config = {'operator': 'contains', 'value_type': 'text', 'value': '标记'}
    if router_kind == 'multi_route':
        config = {'routes': [{'label': str(i), **config, 'value': text} for i, text in enumerate(['标记', '封套'])]}
    raw['nodes'].insert(0, {'ref': 'route', 'kind': router_kind, 'title': '合成分流', 'task_ids': [],
        'inputs': [{'port': 'value', 'source_ref': 'input', 'source_port': 'user_input'}], 'config': config})
    paths = {outcome: [step('inspect'), step('advise')] for outcome in outcomes}
    if distinct_work:
        plan = versioned(_plan([('inspect', []), ('advise', ['inspect'])]))
        for index, outcome in enumerate(outcomes):
            ref = f'work_{index}'
            node = deepcopy(raw['nodes'][1])
            node['ref'] = ref
            raw['nodes'].append(node)
            paths[outcome].insert(0, step(ref))
        request.max_agents = len(outcomes) + 2
    raw['control_flow'] = [step('route', paths)]
    recipe = parse_generation_recipe(raw)
    flow = [step('route', {outcome: paths[outcome][:-2] for outcome in outcomes}), step('inspect'), step('advise')]
    return recipe, plan, request, snapshot, flow


def patch_for(recipe, plan, request, snapshot, flow):
    return {'protocol': 'plan_recipe_repair_v1',
            'base_checksum': joint_repair_contract(plan, recipe, request, snapshot, target=None)['base_checksum'],
            'operations': [{'op': 'replace_control_flow', 'control_flow': flow}]}


@pytest.mark.parametrize('router_kind', ['condition', 'multi_route'])
@pytest.mark.parametrize('distinct_work', [False, True])
def test_complete_identical_agent_suffix_is_equivalent_but_needs_full_validation(router_kind, distinct_work):
    recipe, plan, request, snapshot, flow = duplicate_case(router_kind=router_kind, distinct_work=distinct_work)
    before = recipe.model_dump_json(), plan.model_dump_json()
    initial = compile_pair(recipe, plan, request, snapshot)
    assert not initial[2]['valid']
    with pytest.raises(RecipeControlFlowError) as caught:
        lower_generation_recipe(recipe, request, snapshot)
    assert caught.value.code == 'RECIPE_REPEATED_NODE'
    updated_plan, repaired, receipt = apply_joint_repair(plan, recipe,
        patch_for(recipe, plan, request, snapshot, flow), request, snapshot, target=None)
    assert receipt['status'] == 'prepared'
    result = compile_pair(repaired, updated_plan, request, snapshot)
    assert result[2]['valid'], result[3]
    assert before == (recipe.model_dump_json(), plan.model_dump_json())


def test_joint_prompt_exposes_only_proven_common_suffixes():
    recipe, plan, request, snapshot, flow = duplicate_case(distinct_work=True)
    payload = json.loads(MetaPlannerV2Service._joint_repair_prompt(request, plan, snapshot, None,
        recipe=recipe, issues=['RECIPE_REPEATED_NODE'], recipe_diagnostics={}))
    proof = payload['joint_contract']['control_flow_repair']
    assert proof['authority'] == 'structural_equivalence_only'
    assert proof['common_suffixes'] == [{'router_ref': 'route', 'node_refs': ['inspect', 'advise']}]
    assert proof['automatic_rewrite'] is False
    assert proof['requires_full_revalidation'] is True


@pytest.mark.parametrize('attack', ['partial', 'reorder', 'drop_branch', 'omit_node', 'parallel', 'wrong_outcome'])
def test_factoring_cannot_authorize_an_incomplete_or_changed_path(attack):
    recipe, plan, request, snapshot, flow = duplicate_case()
    if attack == 'partial':
        flow = [step('route', {'matched': [step('inspect')], 'unmatched': [step('inspect')]}), step('advise')]
    elif attack == 'reorder':
        flow = [flow[0], flow[2], flow[1]]
    elif attack == 'drop_branch':
        flow[0]['branches'].pop()
    elif attack == 'omit_node':
        flow.pop(1)
    elif attack == 'parallel':
        flow = [flow[0], {'type': 'parallel', 'paths': [[step('inspect')], [step('advise')]]}]
    else:
        flow[0]['branches'][0]['outcome_ref'] = 'invented'
    before = recipe.model_dump_json(), plan.model_dump_json()
    with pytest.raises(ValueError):
        apply_joint_repair(plan, recipe, patch_for(recipe, plan, request, snapshot, flow), request, snapshot, target=None)
    assert before == (recipe.model_dump_json(), plan.model_dump_json())


@pytest.mark.parametrize('hazard', ['resource', 'missing_outcome', 'duplicate_outcome', 'error_prefix', 'parallel_prefix'])
def test_equivalence_witness_requires_complete_flat_resource_free_fallthrough(hazard):
    recipe, plan, request, snapshot, flow = duplicate_case()
    raw = recipe.model_dump(mode='json')
    branches = raw['control_flow'][0]['branches']
    if hazard == 'resource':
        raw['nodes'][1]['resource_ref'] = {'resource_id': 'synthetic-bound-agent'}
    elif hazard == 'missing_outcome':
        branches.pop()
    elif hazard == 'duplicate_outcome':
        branches[1]['outcome_ref'] = branches[0]['outcome_ref']
    elif hazard == 'error_prefix':
        raw['nodes'].append({'ref': 'stop', 'kind': 'terminate_error', 'title': '错误',
            'task_ids': [], 'inputs': [], 'config': {'error_message': '合成失败'}})
        branches[0]['steps'].insert(0, step('stop'))
        flow[0]['branches'][0]['steps'].append(step('stop'))
    else:
        branches[0]['steps'].insert(0, {'type': 'parallel', 'paths': [[step('inspect')], [step('advise')]]})
    recipe = parse_generation_recipe(raw)
    proof = joint_repair_contract(plan, recipe, request, snapshot, target=None)['control_flow_repair']
    assert proof['common_suffixes'] == []
    with pytest.raises(ValueError):
        apply_joint_repair(plan, recipe, patch_for(recipe, plan, request, snapshot, flow), request, snapshot, target=None)


def test_structural_factoring_does_not_clear_a_frozen_business_choice():
    recipe, _, request, snapshot, flow = duplicate_case()
    request.goal = '原文含标记时专审，否则普通审核；基于实际审核给出建议。'
    first = ready(_plan([('inspect', []), ('advise', ['inspect'])]))
    first['input_choice'] = requirement(literal('标记', 'inspect'), fallback='inspect')
    plan = parse_planning_decision(first, operations=planning_operations(request, snapshot), goal=request.goal)
    updated, repaired, receipt = apply_joint_repair(plan, recipe,
        patch_for(recipe, plan, request, snapshot, flow), request, snapshot, target=None)
    assert receipt['status'] == 'prepared'
    result = compile_pair(repaired, updated, request, snapshot)
    assert not result[2]['valid']
    assert any('TASK_BRANCH_' in issue for issue in result[3])
    assert updated.generation_semantics.input_choice == plan.generation_semantics.input_choice


def test_factoring_cannot_make_a_branch_only_input_available_everywhere():
    recipe, plan, request, snapshot, flow = duplicate_case(distinct_work=True)
    recipe.nodes[1].config['task_input'] = '{{work_0.result}}'
    updated, repaired, receipt = apply_joint_repair(plan, recipe,
        patch_for(recipe, plan, request, snapshot, flow), request, snapshot, target=None)
    assert receipt['status'] == 'prepared'
    result = compile_pair(repaired, updated, request, snapshot)
    assert not result[2]['valid'] and result[3]


@pytest.mark.parametrize('attack', ['predicate', 'identity', 'group_replacement', 'budget'])
def test_equivalent_flow_does_not_expand_the_rest_of_the_repair_contract(attack):
    recipe, plan, request, snapshot, flow = duplicate_case()
    patch = patch_for(recipe, plan, request, snapshot, flow)
    if attack in {'predicate', 'identity'}:
        node = recipe.nodes[0 if attack == 'predicate' else 1]
        config = deepcopy(node.config)
        config['value' if attack == 'predicate' else 'model_id'] = 'changed'
        patch['operations'].append({'op': 'update_node', 'node_ref': node.ref, 'config': config})
    elif attack == 'budget':
        request.max_agents += 1
    else:
        patch['operations'].append({'op': 'replace_agent_group', 'source_refs': ['inspect'],
            'replacements': [{'source_refs': ['inspect'], 'ref': 'inspect', 'title': '替换', 'task_input': '{{input.user_input}}'}]})
    with pytest.raises(ValueError):
        apply_joint_repair(plan, recipe, patch, request, snapshot, target=None)


def test_repair_retains_explicit_delivery_duties_but_never_merges_outputs_automatically():
    from server.workflow_native.control_data import select_output_v2
    recipe, plan, request, snapshot, flow = duplicate_case()
    plan.tasks[-1].output_contract = '交付检查清单、原句依据和补办建议，不只返回建议。'
    plan.tasks[-1].acceptance = '逐项保留清单和依据，然后给出对应建议。'
    recipe.nodes[-1].config['role_prompt'] = plan.tasks[-1].output_contract
    updated, repaired, _ = apply_joint_repair(plan, recipe,
        patch_for(recipe, plan, request, snapshot, flow), request, snapshot, target=None)
    assert updated.tasks[-1] == plan.tasks[-1]
    assert repaired.nodes[-1].config == recipe.nodes[-1].config
    result = compile_pair(repaired, updated, request, snapshot)
    assert result[2]['valid'], result[3]
    nodes = result[1]['draft']['workflow']['nodes']
    final = next(n['data'] for n in nodes if n['data'].get('plannerRef') == 'advise')
    first = next(n['data'] for n in nodes if n['data'].get('plannerRef') == 'inspect')
    output = next(n['data'] for n in nodes if n['type'] == 'output')
    from server.meta_agent.node_adapters import TASK_DELIVERY_CONTEXT_FIELD, source_role_prompt
    assert source_role_prompt(final) == plan.tasks[-1].output_contract
    assert plan.tasks[-1].output_contract in final[TASK_DELIVERY_CONTEXT_FIELD]
    for text in ('ONLY_ADVICE', 'CHECKLIST\nSOURCE_QUOTE\nADVICE'):
        _, selected, _ = select_output_v2(output, {first['outputVariable']: 'CHECKLIST\nSOURCE_QUOTE', final['outputVariable']: text})
        assert selected == text


@pytest.mark.parametrize('stage', ['task_plan', 'task_plan_v1'])
def test_branch_intent_guidance_is_shared_by_prompt_and_schema_without_changing_fields(stage):
    from server.meta_agent.generation_harness import INPUT_CHOICE_RULE, _DECISION
    recipe, plan, request, snapshot = delivery_case()
    request.goal += "若原文包含“抄送”则另行复核，否则登记。"
    system, prompt = prepare_generation_prompt(stage, '', stage_prompt(stage, recipe, plan, request, snapshot), request, snapshot)
    body = json.loads(prompt)
    choice = body['required_schema']['$defs']['ReadyDecision']['properties']['input_choice']
    assert INPUT_CHOICE_RULE in system and choice['description'] == INPUT_CHOICE_RULE
    original = _DECISION.json_schema()['$defs']['ReadyDecision']['properties']['input_choice']
    assert choice == original
    assert body['final_delivery_contract']['automatic_content_verification'] is False


@pytest.mark.asyncio
@pytest.mark.parametrize('repair_mode', ['equivalent', 'partial', 'manual'])
async def test_three_mock_calls_accept_only_the_fully_revalidated_pair(tmp_path, repair_mode):
    recipe, plan, request, snapshot, flow = duplicate_case()
    calls = []

    async def completion(model, system, prompt, temperature, limit):
        calls.append(json.loads(prompt))
        assert model == request.planner_model_id and len(calls) <= 3
        if len(calls) == 1:
            return plan.model_dump_json()
        if len(calls) == 2:
            return recipe.model_dump_json()
        patch = patch_for(recipe, plan, request, snapshot, flow)
        if repair_mode == 'partial':
            patch['operations'][0]['control_flow'] = [step('route', {
                'matched': [step('inspect')], 'unmatched': [step('inspect')]}), step('advise')]
        elif repair_mode == 'manual':
            patch.update(decision='manual_required', operations=[])
        return json.dumps(patch)

    service, authoring = make_service(tmp_path, completion)
    result = await service.generate(request, snapshot)
    proposal = authoring.proposal_store.require(result.proposal_id)
    report = proposal.payload['meta_planner_report']
    assert len(calls) == 3
    assert result.validation['valid'] is (repair_mode == 'equivalent')
    assert proposal.status == 'pending' and proposal.revision == 1
    assert authoring.xpert_store.list_xperts() == []
    assert len(report['generation_evidence']['calls']) == 3
