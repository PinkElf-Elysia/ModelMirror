"""Offline task identity controls, independent of held-out request wording."""
from copy import deepcopy
import json

import pytest
from jsonschema import Draft202012Validator

from server.meta_agent.generation_harness import prepare_generation_prompt
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.tests.test_meta_planner_dependency_evidence import audit_case, check, parse, prompt, sample_recipe
from server.tests.test_meta_planner_generation_harness import ready
from server.tests.test_meta_planner_joint_semantics import make_service
from server.tests.test_meta_planner_planning_consistency import offline_only
from server.tests.test_meta_planner_task_graph_contract import _plan


def unknown_implementations():
    req, snap, fixed = audit_case()
    wrong = deepcopy(fixed)
    wrong['input_choice']['cases'][0]['task_id'] = 'stamp_impl'
    wrong['input_choice']['default_task_id'] = 'page_impl'
    wrong['plan']['generation_semantics']['alternatives'] = [
        {'task_id': 'review', 'dependencies': ['stamp_impl', 'page_impl']}]
    return req, snap, wrong, fixed


def test_structural_schema_is_not_cross_reference_or_path_proof():
    req, snap, wrong, fixed = unknown_implementations()
    for old in (None, wrong):
        schema = prompt(req, snap, old)['required_schema']
        Draft202012Validator.check_schema(schema)
        assert Draft202012Validator(schema).is_valid(wrong)
        assert Draft202012Validator(schema).is_valid(fixed)
    with pytest.raises(ValueError, match='TASK_ALTERNATIVE_INVALID'):
        parse(req, wrong)
    branch_only = deepcopy(wrong)
    branch_only['plan']['generation_semantics']['alternatives'] = []
    with pytest.raises(ValueError, match='TASK_BRANCH_TASK_UNKNOWN'):
        parse(req, branch_only)


def test_one_feedback_names_all_unknown_dependency_and_branch_references():
    req, snap, wrong, _ = unknown_implementations()
    frozen = deepcopy(wrong)
    body = prompt(req, snap, wrong)
    feedback = body['task_reference_feedback']
    assert feedback['authority'] == 'reference_diagnostics_only'
    assert feedback['status'] == 'failed'
    assert feedback['declared_task_ids'] == ['date', 'review', 'publish_note']
    assert feedback['blocked_checks'] == ['control_scenarios', 'task_requirements_per_path']
    expected = [
        (['plan', 'generation_semantics', 'alternatives', 0, 'dependencies', 0], 'stamp_impl', False),
        (['plan', 'generation_semantics', 'alternatives', 0, 'dependencies', 1], 'page_impl', False),
        (['input_choice', 'cases', 0, 'task_id'], 'stamp_impl', None),
        (['input_choice', 'default_task_id'], 'page_impl', None),
    ]
    assert [(i['path'], i['ref'], i['direct_predecessor']) for i in feedback['issues']] == expected
    assert all(i['code'] == 'TASK_REFERENCE_UNKNOWN' and i['declared'] is False for i in feedback['issues'])
    assert all(i['valid_direct_predecessors'] == [] for i in feedback['issues'][:2])
    assert wrong == frozen and json.loads(body['invalid_task_plan']) == wrong
    assert body['planning_consistency']['checks'][-1]['status'] == 'blocked'
    assert 'task_reference_feedback' not in prompt(req, snap)


def test_first_and_repair_schema_share_field_guidance_without_freezing_old_task_ids():
    req, snap, wrong, _ = unknown_implementations()
    initial, repair = prompt(req, snap), prompt(req, snap, wrong)
    assert initial['generation_semantics_contract'] == repair['generation_semantics_contract']
    contract = initial['generation_semantics_contract']
    fields = contract['fields']
    paths = [('AssessedTask', 'task_id', 'task_id'), ('AssessedTask', 'depends_on', 'depends_on'),
        ('AssessedTask', 'result_inputs', 'result_inputs'),
        ('GenerationDependencyAlternative', 'task_id', 'alternative_owner'),
        ('GenerationDependencyAlternative', 'dependencies', 'alternative_dependencies'),
        ('InputTextCase', 'task_id', 'branch_target'), ('InputTextChoice', 'default_task_id', 'branch_target')]
    for body in (initial, repair):
        for definition, field, key in paths:
            schema_field = body['required_schema']['$defs'][definition]['properties'][field]
            assert schema_field['description'] == fields[key]
            assert 'enum' not in schema_field and 'enum' not in schema_field.get('items', {})
    assert 'node_ref' in fields['task_id'] and 'plan.tasks' in fields['branch_target']
    assert '共享' in contract['rule'] and '不同职责' in contract['rule']


@pytest.mark.parametrize('shape', ['serial', 'parallel', 'shared', 'split', 'error'])
def test_legal_relationship_shapes_do_not_receive_false_reference_errors(shape):
    req, snap, fixed = audit_case(split=shape == 'split')
    if shape in ('serial', 'parallel'):
        rows = [('source', []), ('final', ['source'])] if shape == 'serial' else [
            ('left', []), ('right', []), ('final', ['left', 'right'])]
        fixed = ready(_plan(rows))
    elif shape == 'error':
        fixed['input_choice']['default_task_id'] = None
    assert parse(req, fixed)
    assert 'task_reference_feedback' not in prompt(req, snap, fixed)
    if shape in ('shared', 'split'):
        issues, proof = check(req, snap, parse(req, fixed), sample_recipe(split=shape == 'split'))
        assert issues == [] and proof['scenario_count'] == 2
        assert proof['result_consumption']['status'] == 'passed'


@pytest.mark.parametrize('split', [False, True])
def test_unknown_aliases_can_be_corrected_without_deleting_existing_requirements(split):
    req, snap, wrong, fixed = unknown_implementations()
    if split:
        # A malformed plan is not a permission to drop a proven downstream dependency.
        wrong['plan']['tasks'][-1]['depends_on'] = ['date', 'stamp_impl', 'page_impl']
        wrong['plan']['tasks'][-1]['result_inputs'] = ['date', 'stamp_impl', 'page_impl']
        _, _, fixed = audit_case(split=True)
    plan = parse(req, fixed, previous=wrong)
    assert check(req, snap, plan, sample_recipe(split=split))[0] == []
    weakened = deepcopy(fixed)
    weakened['plan']['tasks'][-1]['result_inputs'].remove('date')
    with pytest.raises(ValueError, match='TASK_RESULT_REQUIREMENT_DROPPED'):
        parse(req, weakened, previous=wrong)
    for damaged in (None, {**fixed['input_choice'], 'cases': [
        {**fixed['input_choice']['cases'][0], 'text': '日期'}]}):
        with pytest.raises(ValueError, match='TASK_BRANCH_REQUIREMENT_CHANGED'):
            parse(req, {**fixed, 'input_choice': damaged}, previous=wrong)


@pytest.mark.parametrize('field', ['depends_on', 'result_inputs', 'alternative_owner', 'alternative_dependency'])
def test_reference_feedback_covers_task_relations_not_just_branch_aliases(field):
    req, snap, fixed = audit_case()
    if field in ('depends_on', 'result_inputs'):
        fixed['plan']['tasks'][-1][field].append('undeclared')
        expected = ['plan', 'tasks', 2, field, 2]
    else:
        fixed['plan']['generation_semantics']['alternatives'] = [
            {'task_id': 'undeclared' if field == 'alternative_owner' else 'review',
             'dependencies': ['date', 'publish_note']}]
        expected = ['plan', 'generation_semantics', 'alternatives', 0,
                    'task_id' if field == 'alternative_owner' else 'dependencies']
        if field == 'alternative_dependency':
            expected.append(0)
    issues = prompt(req, snap, fixed)['task_reference_feedback']['issues']
    row = next(i for i in issues if i['path'] == expected)
    assert row['code'] == ('TASK_REFERENCE_NOT_PREDECESSOR' if field == 'alternative_dependency' else 'TASK_REFERENCE_UNKNOWN')
    if field == 'alternative_dependency':
        assert row['declared'] and row['direct_predecessor'] is False


@pytest.mark.parametrize('damage', ['large_tasks', 'duplicate_tasks', 'large_groups', 'large_cases', 'malformed'])
def test_bounded_feedback_marks_incomplete_evidence_instead_of_certifying_a_prefix(damage):
    req, snap, wrong, _ = unknown_implementations()
    if damage == 'large_tasks':
        wrong['plan']['tasks'] *= 3
    elif damage == 'duplicate_tasks':
        wrong['plan']['tasks'][1]['task_id'] = 'date'
    elif damage == 'large_groups':
        wrong['plan']['generation_semantics']['alternatives'] *= 9
    elif damage == 'large_cases':
        wrong['input_choice']['cases'] *= 9
    else:
        wrong['plan']['tasks'][-1]['depends_on'] = 'not_an_array'
    body = prompt(req, snap, wrong)
    feedback = body['task_reference_feedback']
    assert feedback['blocked_paths'] and feedback['status'] in ('blocked', 'failed')
    assert feedback['blocked_checks'] == ['control_scenarios', 'task_requirements_per_path']
    assert len(feedback['issues']) <= 209
    if damage == 'malformed':
        assert not any(i['path'][:4] == ['plan', 'tasks', 2, 'result_inputs'] for i in feedback['issues'])
    elif damage in ('large_tasks', 'duplicate_tasks'):
        assert feedback['issues'] == [] and feedback['status'] == 'blocked'
    with pytest.raises(ValueError):
        parse(req, wrong)


def test_private_ids_and_arbitrary_keys_are_not_copied_into_structural_feedback():
    req, snap, wrong, _ = unknown_implementations()
    wrong['input_choice']['default_task_id'] = 'api_key_private_marker'
    wrong['plan']['generation_semantics']['alternatives'][0]['dependencies'][0] = {'secret': 'private-value'}
    wrong['input_choice']['ignored_secret_field'] = 'private-value'
    feedback = prompt(req, snap, wrong)['task_reference_feedback']
    rendered = json.dumps(feedback)
    assert all(s not in rendered for s in ('api_key_private_marker', 'private-value', 'ignored_secret_field'))
    assert any(i['ref'] is None for i in feedback['issues'])


def test_stop_only_never_offers_plan_correction():
    req, snap, wrong, _ = unknown_implementations()
    raw = json.loads(MetaPlannerV2Service._plan_repair_prompt(req, snap, json.dumps(wrong), ['测试错误'], context_harness_enabled=True))
    raw['stop_only'] = True
    raw['task_reference_feedback'] = {'untrusted': True}
    body = json.loads(prepare_generation_prompt('task_plan_v1', '', json.dumps(raw), req, snap)[1])
    assert 'task_reference_feedback' not in body and 'generation_semantics_contract' not in body
    assert 'ReadyDecision' not in body['required_schema']['$defs']


@pytest.mark.asyncio
@pytest.mark.parametrize('mode', ['fixed', 'missing_result', 'repeat_wrong'])
async def test_actual_service_corrects_plan_then_runs_full_recipe_gates_within_three_calls(tmp_path, mode):
    req, snap, wrong, fixed = unknown_implementations()
    replies = [wrong, wrong if mode == 'repeat_wrong' else fixed, sample_recipe(missing=mode == 'missing_result')]
    frozen = deepcopy(replies)
    calls = []

    async def completion(model, system, raw, *_):
        calls.append(json.loads(raw))
        assert model == req.planner_model_id and len(calls) <= 3
        if len(calls) < 3:
            assert 'task_reference_feedback' in system
        return json.dumps(replies[len(calls)-1], ensure_ascii=False)

    service, authoring = make_service(tmp_path, completion)
    service.context_harness_enabled = True
    if mode == 'repeat_wrong':
        with pytest.raises(ValueError, match='Task-plan repair failed.*TASK_ALTERNATIVE_INVALID'):
            await service.generate(req, snap)
        assert len(calls) == 2
    else:
        result = await service.generate(req, snap)
        assert len(calls) == 3
        proposal = authoring.proposal_store.require(result.proposal_id)
        assert proposal.status == 'pending' and proposal.revision == 1
        report = proposal.payload['meta_planner_report']
        assert report['repair_protocol'] == 'task_plan_v1' and 'joint_repair' not in report
        semantics = calls[2]['task_constraints']['generation_semantics']
        assert semantics['input_choice'] == fixed['input_choice']
        assert semantics['result_inputs'] == {'publish_note': ['date', 'review']}
        assert report['plan']['generation_semantics'] == semantics
        assert result.validation['valid'] is (mode == 'fixed')
        proof = report['generation_diagnostics'][-1]['planning_consistency']['checks'][-1]
        assert proof['result_consumption']['status'] == ('failed' if mode == 'missing_result' else 'passed')
    assert len(calls[1]['task_reference_feedback']['issues']) == 4
    assert replies == frozen and not authoring.xpert_store.list_xperts()
