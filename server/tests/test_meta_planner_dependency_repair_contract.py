"""Offline AND/choice and task/node identity controls, without retest wording."""
from copy import deepcopy
import json

import pytest
from jsonschema import Draft202012Validator
from pydantic import ValidationError

from server.meta_agent.generation_harness import prepare_generation_prompt
from server.meta_agent.generation_recipe import parse_generation_recipe
from server.meta_agent.generation_recipe import recipe_schema
from server.meta_agent.joint_repair import apply_joint_repair, joint_repair_contract, joint_repair_schema
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.tests.test_meta_planner_dependency_evidence import audit_case, check, parse, prompt, sample_recipe
from server.tests.test_meta_planner_joint_semantics import case, joint_payload, make_service
from server.tests.test_meta_planner_planning_consistency import offline_only
from server.tests.test_meta_planner_task_graph_contract import _context, _plan


@pytest.mark.parametrize('rename', [False, True])
def test_shared_branch_task_cannot_be_padded_into_an_exclusive_dependency(rename):
    req, snap, fixed = audit_case()
    if rename:
        replacements = {'date': 'sources', 'review': 'audit', 'publish_note': 'delivery'}
        # Rename identifiers structurally; prose is intentionally irrelevant to this check.
        for task in fixed['plan']['tasks']:
            task['task_id'] = replacements[task['task_id']]
            for field in ('depends_on', 'result_inputs'):
                task[field] = [replacements[ref] for ref in task.get(field, [])]
        fixed['input_choice']['cases'][0]['task_id'] = 'audit'
        fixed['input_choice']['default_task_id'] = 'audit'
    common, shared, owner = [task['task_id'] for task in fixed['plan']['tasks']]
    singleton = deepcopy(fixed)
    singleton['plan']['generation_semantics']['alternatives'] = [
        {'task_id': owner, 'dependencies': [shared]}]
    with pytest.raises(ValidationError):
        parse(req, singleton)
    padded = deepcopy(singleton)
    padded['plan']['generation_semantics']['alternatives'][0]['dependencies'].insert(0, common)
    for previous in (None, singleton):
        with pytest.raises(ValueError, match='TASK_ALTERNATIVE_SHARED_BRANCH_TASK'):
            parse(req, padded, previous=previous)
    repaired = parse(req, fixed, previous=singleton)
    assert repaired.tasks[-1].depends_on == [common, shared]
    assert repaired.generation_semantics.result_inputs[owner] == [common, shared]
    assert repaired.generation_semantics.alternatives == []
    feedback = prompt(req, snap, singleton)['task_dependency_feedback']
    assert feedback['authority'] == 'declared_relation_consistency_only'
    assert feedback['shared_branch_task_id'] == shared
    assert feedback['issues'][0]['declared_required_dependencies'] == [common]
    assert feedback['issues'][0]['code'] == 'TASK_ALTERNATIVE_CARDINALITY'
    assert feedback['blocked_checks'] == ['control_scenarios', 'task_requirements_per_path']


def test_parallel_shape_contract_is_shared_with_schema_and_repairs():
    req, snap, _, plan, recipe = context()
    schema = recipe_schema(req, snap)
    definition = schema['$defs']['FlowParallel']['properties']['paths']
    initial = body_for(req, snap, plan)
    repaired = body_for(req, snap, plan, recipe)
    contract = initial['compiler_tools']['structured_flow']
    assert contract == repaired['compiler_tools']['structured_flow']
    assert contract['parallel']['min_paths'] == definition['minItems'] == 2
    assert contract['parallel']['max_paths'] == definition['maxItems'] == 8
    assert contract['parallel']['rule'] == definition['description']
    assert len(contract['parallel']['example']['paths']) == 2
    assert '不会自动' in contract['rule']
    broken = sample_recipe()
    parallel = broken['control_flow'][0]
    # Two router outlets are not two parallel paths, even with all nodes retained.
    broken['control_flow'] = [parallel['paths'][0][0],
        {'type': 'parallel', 'paths': [parallel['paths'][1]]}, *broken['control_flow'][1:]]
    assert not Draft202012Validator(schema).is_valid(broken)
    with pytest.raises(ValidationError):
        parse_generation_recipe(broken)


@pytest.mark.asyncio
@pytest.mark.parametrize('padded,single_path', [(False, False), (True, False), (False, True), (True, True)])
async def test_plan_relation_repair_and_recipe_shape_share_the_three_call_boundary(tmp_path, padded, single_path):
    req, snap, fixed = audit_case()
    wrong = deepcopy(fixed)
    wrong['plan']['generation_semantics']['alternatives'] = [
        {'task_id': 'publish_note', 'dependencies': ['review']}]
    corrected = deepcopy(fixed)
    if padded:
        corrected['plan']['generation_semantics']['alternatives'] = [
            {'task_id': 'publish_note', 'dependencies': ['date', 'review']}]
    raw = sample_recipe()
    if single_path:
        raw['control_flow'][0]['paths'] = [[*raw['control_flow'][0]['paths'][0],
                                           *raw['control_flow'][0]['paths'][1]]]
    before = deepcopy((wrong, corrected, raw))
    calls = []

    async def completion(model, system, body, *_):
        calls.append(json.loads(body))
        assert model == req.planner_model_id and len(calls) <= 3
        if len(calls) == 2:
            assert calls[-1]['task_dependency_feedback']['shared_branch_task_id'] == 'review'
            assert '不证明互斥' in ''.join(calls[-1]['validation_issues'])
        return json.dumps([wrong, corrected, raw][len(calls) - 1], ensure_ascii=False)

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    if padded:
        with pytest.raises(ValueError, match='Task-plan repair failed: TASK_ALTERNATIVE_SHARED_BRANCH_TASK'):
            await service.generate(req, snap)
        assert len(calls) == 2 and not authoring.proposal_store.list()
        assert not authoring.xpert_store.list_xperts()
        assert before == (wrong, corrected, raw)
        return
    result = await service.generate(req, snap)
    assert len(calls) == 3
    assert result.validation['valid'] is (not single_path)
    proposal = authoring.proposal_store.require(result.proposal_id)
    assert proposal.status == 'pending' and proposal.revision == 1
    assert not authoring.xpert_store.list_xperts()
    report = proposal.payload['meta_planner_report']
    assert report['repair_protocol'] == 'task_plan_v1' and 'joint_repair' not in report
    if not padded and not single_path:
        proof = report['generation_diagnostics'][-1]['planning_consistency']['checks'][-1]
        assert proof['scenario_count'] == 2 and proof['result_consumption']['status'] == 'passed'
    assert before == (wrong, corrected, raw)


def context(*, split=False, wrong_group=False, missing_router=False):
    req, snap, decision = audit_case(split=split)
    if wrong_group:
        decision['plan']['generation_semantics']['alternatives'] = [
            {'task_id': 'publish_note', 'dependencies': ['date', 'review']}]
        # Without an explicit arm map the declaration alone cannot refute the
        # group. Keep testing the authoritative graph proof and joint repair.
        req.goal += ' 固定使用 condition 节点。'
        decision.update(input_choice=None, required_operations=['condition'],
                        router_requirements={'condition': 'condition'})
    plan = parse(req, decision)
    raw = sample_recipe(split=split)
    if missing_router:
        raw['nodes'] = [n for n in raw['nodes'] if n['ref'] != 'select']
    return req, snap, decision, plan, parse_generation_recipe(raw)


def test_relation_feedback_and_schema_keep_shared_and_distinct_task_semantics():
    req, snap, fixed = audit_case()
    body = prompt(req, snap)
    description = body['required_schema']['$defs']['GenerationDependencyAlternative']['properties']['dependencies']['description']
    assert '同一已声明任务若覆盖 input_choice 的全部出口' in description
    assert '不能与其他前置职责放入 alternatives' in description
    assert 'task_dependency_feedback' not in body
    req, snap, distinct = audit_case(split=True)
    wrong = deepcopy(distinct)
    wrong['plan']['generation_semantics']['alternatives'][0]['dependencies'] = ['seal']
    feedback = prompt(req, snap, wrong)['task_dependency_feedback']
    assert feedback['shared_branch_task_id'] is None
    # Correction can add the other actual branch task; it is not frozen to AND.
    plan = parse(req, distinct, previous=wrong)
    assert plan.generation_semantics.alternatives[0].dependencies == ['seal', 'layout']
    assert check(req, snap, plan, sample_recipe(split=True))[0] == []


def test_legacy_shared_task_group_stays_readable_and_fails_authoritative_graph_proof():
    from server.meta_agent.schemas import MetaPlannerTaskPlan
    req, snap, fixed = audit_case()
    raw = parse(req, fixed).model_dump(mode='json')
    raw['generation_semantics']['alternatives'] = [{'task_id': 'publish_note', 'dependencies': ['date', 'review']}]
    legacy = MetaPlannerTaskPlan.model_validate(raw)
    issues, proof = check(req, snap, legacy, sample_recipe())
    assert any('TASK_ALTERNATIVES_NOT_EXCLUSIVE' in issue for issue in issues)
    assert proof['status'] == 'failed'


@pytest.mark.parametrize('choice', ['unknown', 'error_arm'])
def test_incomplete_choice_is_not_misreported_as_a_proven_shared_task(choice):
    req, snap, raw = audit_case()
    raw['plan']['generation_semantics']['alternatives'] = [
        {'task_id': 'publish_note', 'dependencies': ['date', 'review']}]
    if choice == 'unknown':
        req.goal += ' 固定使用 condition 节点。'
        raw.update(input_choice=None, required_operations=['condition'],
                   router_requirements={'condition': 'condition'})
    else:
        raw['input_choice']['default_task_id'] = None
    plan = parse(req, raw)
    assert 'task_dependency_feedback' not in prompt(req, snap, raw)
    # Lack of an early contradiction is not permission to skip the full graph.
    issues, proof = check(req, snap, plan, sample_recipe())
    assert any('TASK_ALTERNATIVES_NOT_EXCLUSIVE' in issue for issue in issues)
    assert proof['status'] == 'failed'


def test_identity_and_relation_feedback_both_survive_a_combined_plan_error():
    req, snap, wrong = audit_case()
    wrong['plan']['generation_semantics']['alternatives'] = [
        {'task_id': 'publish_note', 'dependencies': ['unresolved']}]
    body = prompt(req, snap, wrong)
    assert body['task_reference_feedback']['issues'][0]['code'] == 'TASK_REFERENCE_UNKNOWN'
    relation = body['task_dependency_feedback']
    assert relation['issues'][0]['code'] == 'TASK_ALTERNATIVE_CARDINALITY'
    assert relation['issues'][0]['declared_member_ids'] == []
    assert relation['blocked_checks'] == ['control_scenarios', 'task_requirements_per_path']


def test_partial_relation_feedback_never_calls_members_of_other_groups_required():
    req, snap, wrong = audit_case(split=True)
    wrong['plan']['generation_semantics']['alternatives'].append(
        {'task_id': 'publish_note', 'dependencies': ['date']})
    issue = prompt(req, snap, wrong)['task_dependency_feedback']['issues'][0]
    assert issue['declared_required_dependencies'] == []


def patch_for(req, snap, plan, recipe, **kwargs):
    return {'protocol': 'plan_recipe_repair_v1',
            'base_checksum': joint_repair_contract(plan, recipe, req, snap, target=None)['base_checksum'],
            'decision': 'repair', 'alternatives': [], 'operations': [], **kwargs}


def body_for(req, snap, plan, recipe=None):
    if recipe is None:
        raw = MetaPlannerV2Service._recipe_prompt(req, plan, snap, None)
        stage = 'capability_compile'
    else:
        raw = MetaPlannerV2Service._joint_repair_prompt(req, plan, snap, None,
            recipe=recipe, issues=[], recipe_diagnostics={})
        stage = 'plan_recipe_repair_v1'
    return json.loads(prepare_generation_prompt(stage, '', raw, req, snap)[1])


@pytest.mark.parametrize('split', [False, True])
def test_same_dependency_contract_in_plan_recipe_and_joint_repair(split):
    req, snap, _, plan, recipe = context(split=split)
    initial = prompt(req, snap)
    for body in (body_for(req, snap, plan), body_for(req, snap, plan, recipe)):
        assert body['generation_semantics_contract'] == initial['generation_semantics_contract']
        facts = body['dependency_relations']
        assert facts['authority'] == 'declared_plan_only'
        assert facts['path_proof_status'] == 'blocked'
        owner = next(row for row in facts['tasks'] if row['task_id'] == 'publish_note')
        assert owner['all_of'] == (['date'] if split else ['date', 'review'])
        assert owner['exactly_one_of'] == ([['seal', 'layout']] if split else [])
        assert owner['result_inputs'] == (['date', 'seal', 'layout'] if split else ['date', 'review'])
    examples = initial['generation_semantics_contract']['examples']
    assert examples['shared_task']['alternatives'] == []
    assert examples['distinct_tasks']['alternatives'][0]['dependencies'] == ['option_a', 'option_b']
    assert 'common' not in examples['distinct_tasks']['alternatives'][0]['dependencies']


def test_independent_task_does_not_receive_irrelevant_dependency_contract():
    req, snap = _context()
    plan = _plan([('answer', [])])
    raw = MetaPlannerV2Service._recipe_prompt(req, plan, snap, None)
    _, projected = prepare_generation_prompt('capability_compile', '', raw, req, snap)
    body = json.loads(projected)
    assert 'generation_semantics_contract' not in body and 'dependency_relations' not in body
    assert 'structured_flow' not in body['compiler_tools']
    assert len(projected.encode()) < len(raw.encode())
    assert body['authorized_scope'] == req.scope.model_dump(mode='json')
    assert body['task_constraints']['max_workflow_agent_nodes'] == req.max_agents
    assert 'publish_preflight' in body['compiler_tools']['validation']


@pytest.mark.parametrize('split', [False, True])
def test_legal_shared_or_distinct_choices_keep_required_work_and_results(split):
    req, snap, _, plan, recipe = context(split=split)
    issues, proof = check(req, snap, plan, recipe)
    assert issues == [] and proof['status'] == 'passed'
    assert proof['scenario_count'] == 2
    assert proof['result_consumption']['status'] == 'passed'


def test_declaration_is_not_exclusivity_proof_and_bad_group_can_be_removed_atomically():
    req, snap, _, plan, recipe = context(wrong_group=True)
    before = plan.model_dump_json(), recipe.model_dump_json()
    issues, proof = check(req, snap, plan, recipe)
    assert any('TASK_ALTERNATIVES_NOT_EXCLUSIVE' in issue for issue in issues)
    assert proof['status'] == 'failed'
    fixed, graph, receipt = apply_joint_repair(plan, recipe, patch_for(req, snap, plan, recipe), req, snap, target=None)
    assert fixed.generation_semantics.alternatives == []
    assert fixed.tasks == plan.tasks and fixed.generation_semantics.result_inputs == plan.generation_semantics.result_inputs
    assert graph == recipe and receipt['status'] == 'prepared'
    assert check(req, snap, fixed, graph)[0] == []
    assert before == (plan.model_dump_json(), recipe.model_dump_json())


@pytest.mark.parametrize('dependencies', [['date', 'stamp'], ['date', 'publish_note'], ['date', 'date'], ['date', 'absent']])
def test_joint_schema_binds_alternatives_to_declared_direct_tasks_not_nodes(dependencies):
    req, snap, _, plan, recipe = context()
    schema = joint_repair_schema(plan, recipe, req, snap, target=None)
    Draft202012Validator.check_schema(schema)
    wrong = patch_for(req, snap, plan, recipe, alternatives=[{'task_id': 'publish_note', 'dependencies': dependencies}])
    assert not Draft202012Validator(schema).is_valid(wrong)
    with pytest.raises(ValueError, match='TASK_ALTERNATIVE_INVALID'):
        apply_joint_repair(plan, recipe, wrong, req, snap, target=None)


def test_task_relation_validation_precedes_recipe_edits(monkeypatch):
    req, snap, _, plan, recipe = context()
    from server.meta_agent import joint_repair

    def forbidden(*args, **kwargs):
        pytest.fail('Invalid task identity must be rejected before processing Recipe edits')

    monkeypatch.setattr(joint_repair, 'merge_recipe_edits', forbidden)
    wrong = patch_for(req, snap, plan, recipe, alternatives=[{'task_id': 'publish_note', 'dependencies': ['date', 'stamp']}])
    with pytest.raises(ValueError, match='TASK_ALTERNATIVE_INVALID'):
        apply_joint_repair(plan, recipe, wrong, req, snap, target=None)


def test_replacement_keeps_task_identity_and_projects_inheritance():
    recipe, plan, req, snap = case()
    contract = joint_repair_contract(plan, recipe, req, snap, target=None)
    task_contract = contract['task_identity']
    assert task_contract['declared_task_ids'] == [task.task_id for task in plan.tasks]
    assert task_contract['node_task_bindings']['answer'] == ['answer']
    assert 'node_ref' in task_contract['replacement_rule']
    payload = joint_payload(recipe, plan, req, snap)
    schema = joint_repair_schema(plan, recipe, req, snap, target=None)
    assert Draft202012Validator(schema).is_valid(payload)
    fixed, updated, _ = apply_joint_repair(plan, recipe, payload, req, snap, target=None)
    assert next(n for n in updated.nodes if n.ref == 'other_answer').task_ids == ['answer']
    assert {task.task_id for task in fixed.tasks} == {task.task_id for task in plan.tasks}


def test_missing_control_node_is_outside_joint_repair_surface_not_a_prompt_branch():
    req, snap, _, plan, recipe = context(missing_router=True)
    before = plan.model_dump_json(), recipe.model_dump_json()
    contract = joint_repair_contract(plan, recipe, req, snap, target=None)
    boundary = contract['control_flow_repair']['uneditable_unknown_node_refs']
    assert boundary == ['select']
    schema = joint_repair_schema(plan, recipe, req, snap, target=None)
    Draft202012Validator.check_schema(schema)
    assert schema['properties']['decision']['const'] == 'manual_required'
    stop = patch_for(req, snap, plan, recipe, decision='manual_required')
    assert Draft202012Validator(schema).is_valid(stop)
    preserved, retained, receipt = apply_joint_repair(plan, recipe, stop, req, snap, target=None)
    assert receipt['status'] == 'manual_required' and retained == recipe and preserved == plan
    bypass = patch_for(req, snap, plan, recipe)
    assert not Draft202012Validator(schema).is_valid(bypass)
    with pytest.raises(ValueError, match='JOINT_REPAIR_FLOW_UNPROVEN'):
        apply_joint_repair(plan, recipe, bypass, req, snap, target=None)
    assert before == (plan.model_dump_json(), recipe.model_dump_json())


def test_joint_schema_still_requires_existing_branch_while_repairing_dependencies():
    req, snap, _, plan, recipe = context(wrong_group=True)
    # A schema-valid request still has to pass the authoritative business-flow guard.
    wrong = patch_for(req, snap, plan, recipe, operations=[{'op': 'replace_control_flow', 'control_flow': [
        {'type': 'node', 'node_ref': n.ref} for n in recipe.nodes if n.kind == 'workflow_agent']}])
    assert Draft202012Validator(joint_repair_schema(plan, recipe, req, snap, target=None)).is_valid(wrong)
    with pytest.raises(ValueError, match='JOINT_REPAIR_BUSINESS_FLOW_CHANGED'):
        apply_joint_repair(plan, recipe, wrong, req, snap, target=None)


@pytest.mark.asyncio
@pytest.mark.parametrize('missing_router', [False, True])
async def test_service_uses_one_joint_call_and_complete_revalidation(tmp_path, missing_router):
    req, snap, decision, plan, recipe = context(wrong_group=True, missing_router=missing_router)
    calls = []

    async def completion(model, system, raw, *_):
        calls.append(json.loads(raw))
        assert model == req.planner_model_id and len(calls) <= 3
        if len(calls) == 1:
            return json.dumps(decision, ensure_ascii=False)
        if len(calls) == 2:
            return recipe.model_dump_json()
        body = calls[-1]
        assert body['generation_semantics_contract'] == calls[0]['generation_semantics_contract']
        fixed = {'protocol': 'plan_recipe_repair_v1', 'base_checksum': body['joint_contract']['base_checksum'],
                 'decision': 'manual_required' if missing_router else 'repair', 'alternatives': [], 'operations': []}
        assert Draft202012Validator(body['required_schema']).is_valid(fixed)
        return json.dumps(fixed)

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    result = await service.generate(req, snap)
    assert len(calls) == 3
    proposal = authoring.proposal_store.require(result.proposal_id)
    report = proposal.payload['meta_planner_report']
    assert proposal.status == 'pending' and proposal.revision == 1
    assert report['joint_repair']['status'] == ('manual_required' if missing_router else 'accepted')
    assert result.validation['valid'] is (not missing_router)
    if not missing_router:
        assert result.plan.generation_semantics.alternatives == []
        assert result.plan.generation_semantics.input_choice == plan.generation_semantics.input_choice
        assert result.plan.generation_semantics.result_inputs == plan.generation_semantics.result_inputs
