"""Development counterexamples, never a replay or a score for the frozen corpus."""
from copy import deepcopy
from itertools import product
import json

from jsonschema import Draft202012Validator
import pytest
from fastapi.testclient import TestClient

from server import main
from server.meta_agent.delivery_contract import delivery_profile
from server.meta_agent.generation_harness import PlanningStopped, prepare_generation_prompt
from server.meta_agent.meta_planner_v2 import MetaPlannerV2Service
from server.tests.test_meta_planner_delivery_contract import answer, assess, plan_prompt
from server.tests.test_meta_planner_generation_harness import clarification
from server.tests.test_meta_planner_harness_endpoint import setup_endpoint
from server.tests.test_meta_planner_task_graph_contract import _context


@pytest.mark.parametrize('goal,roles,accepted', [
    ('签发约定提到 XML；归档约定不能使用 XML。', ['required', 'forbidden'], False),
    ('签发约定提到 XML；归档约定提到 JSON。', ['required', 'required'], False),
    ('签发约定提到自然语言段落；归档约定提到 XML。', ['required', 'required'], False),
    ('签发约定提到 CSV；归档约定不能使用 CSV。', ['required', 'forbidden'], False),
    ('最终输出必须是 XML；归档约定不能使用 XML。', ['required', 'forbidden'], False),
    ('最终输出不得采用 XML；归档约定提到 XML。', ['forbidden', 'required'], False),
    ('签发约定提到 XML；归档约定提到 JSON。', ['required', 'context'], True),
    ('签发约定提到 JSON；归档约定提到 YAML。', ['required', 'required'], True),
    ('签发约定提到 CSV；归档约定提到 TSV。', ['required', 'required'], True),
    ('最终输出必须是 JSON；其中备注字段必须是自然语言段落。', ['required', 'context'], True),
    ('签发约定提到 XML；归档约定提到 JSON。如有冲突，以 XML 为准。', ['required', 'required'], True),
    ('允许校对版和归档版分别展示。校对版的约定提到 XML；归档版的约定提到 JSON。', ['required', 'required'], True),
    ('允许校对版和归档版分别展示。校对版的约定提到 XML；校对版的约定提到 JSON。', ['required', 'required'], False),
    ('允许校对版和归档版分别展示。校对版的约定提到 XML；归档版的约定提到 JSON。不得拆成两个版本。', ['required', 'required'], False),
])
def test_ready_schema_and_runtime_agree_on_open_role_combinations(goal, roles, accepted):
    raw = answer(roles)
    # A permitted presentation default cannot change a format obligation.
    raw['plan']['assumptions'] = [{'text': '使用简体中文标题。', 'impact': 'presentation'}]
    if accepted:
        assert assess(goal, raw).tasks
    else:
        with pytest.raises(PlanningStopped):
            assess(goal, raw)
    schema = plan_prompt(goal)['required_schema']
    Draft202012Validator.check_schema(schema)
    assert Draft202012Validator(schema).is_valid(raw) is accepted


@pytest.mark.parametrize('first,second', [('XML', 'XML'), ('XML', 'JSON'), ('JSON', 'YAML'),
                                         ('CSV', 'CSV'), ('CSV', 'TSV'), ('XML', '自然语言段落')])
def test_all_role_pairs_match_existing_runtime_not_a_new_conflict_engine(first, second):
    goal = f'签发约定提到 {first}；归档约定不能使用 {second}。'
    valid = Draft202012Validator(plan_prompt(goal)['required_schema']).is_valid
    for roles in product(('required', 'forbidden', 'context'), repeat=2):
        raw = answer(roles)
        try:
            assess(goal, raw)
            accepted = True
        except PlanningStopped:
            accepted = False
        assert valid(raw) is accepted, roles


@pytest.mark.parametrize('retained', [False, True])
def test_known_role_omission_cannot_disable_ready_conflict_constraints(retained):
    goal = ('签发约定提到 XML；归档约定不能使用 XML。' if retained else
            '最终输出必须是 XML；归档约定不能使用 XML。')
    previous = answer(['required', 'invalid_PRIVATE_TEST']) if retained else None
    projected = plan_prompt(goal, previous)
    valid = Draft202012Validator(projected['required_schema']).is_valid
    raw = {**answer(), 'delivery_formats': {'f2': 'forbidden'}}
    with pytest.raises(PlanningStopped):
        assess(goal, raw, previous=previous)
    assert not valid(raw)
    raw['delivery_formats']['f2'] = 'context'
    assert valid(raw) and assess(goal, raw, previous=previous).tasks
    assert 'PRIVATE_TEST' not in json.dumps(projected)


def test_two_retained_conflicting_roles_cannot_reopen_ready_by_omitting_the_object():
    goal = '签发约定提到 XML；归档约定提到 JSON。'
    previous = answer(['required', 'required'])
    schema = plan_prompt(goal, previous)['required_schema']
    raw = answer()
    assert not Draft202012Validator(schema).is_valid(raw)
    assert not Draft202012Validator(schema).is_valid({**raw, 'delivery_formats': {}})
    assert Draft202012Validator(schema).is_valid({
        'version': 2, 'decision': 'needs_clarification', 'required_operations': [],
        'questions': [{'topic': 'format_priority'}]})
    with pytest.raises(PlanningStopped):
        assess(goal, {**raw, 'delivery_formats': {}}, previous=previous)


def test_presentation_assumptions_have_the_same_explicit_limit_in_schema_and_prompt():
    req, snap = _context()
    req.goal = '签发约定提到 XML；归档约定提到 JSON。'
    system, prompt = prepare_generation_prompt('task_plan', '', MetaPlannerV2Service._plan_prompt(req, snap), req, snap)
    contract = json.loads(prompt)
    description = contract['required_schema']['$defs']['PresentationAssumption']['properties']['text'].get('description', '')
    assert description and description in system
    assert all(term in description for term in ('交付格式', '交付数量', '读者', '业务分支', '授权'))
    assert 'source_conflict=false' in contract['delivery_contract']['rule']
    assert '不表示' in contract['delivery_contract']['rule']
    assert '先核对' in system and '最后' in system


def test_ready_schema_is_a_compatibility_constraint_not_permission_to_relabel_the_goal():
    contract = plan_prompt('签发约定提到 XML；归档约定提到 JSON。')
    roles = contract['required_schema']['$defs']['ReadyDecision']['properties']['delivery_formats']
    assert 'description' in roles
    assert all(word in roles['description'] for word in ('原文', 'context', 'needs_clarification', 'format_priority'))
    valid = Draft202012Validator(contract['required_schema']).is_valid
    raw = answer(['required', 'required'])
    assert not valid(raw)
    # An unsupported operation must still stop at the capability boundary, not trigger a repair.
    raw['required_operations'] = ['outside_scope']
    with pytest.raises(PlanningStopped) as stopped:
        assess('签发约定提到 XML；归档约定提到 JSON。', raw)
    assert stopped.value.code == 'TASK_UNSUPPORTED'


def test_projection_is_bounded_and_repeatable_without_mutating_the_profile():
    goal = '签发约定提到 XML；归档约定提到 JSON。' * 8
    profile = delivery_profile(goal)
    before = deepcopy(profile.projection())
    schema = profile.roles_schema({})
    Draft202012Validator.check_schema(schema)
    assert schema == profile.roles_schema({}) and before == profile.projection()
    assert len(schema.get('allOf', [])) <= 240
    assert len(json.dumps(schema, ensure_ascii=False)) < 40000
    assert not Draft202012Validator(schema).is_valid({f'f{i}': 'required' for i in range(1, 17)})


@pytest.mark.parametrize('mode', ['legacy', 'managed_required'])
@pytest.mark.parametrize('model_stops', [False, True])
def test_public_stop_keeps_model_and_guard_evidence_separate_without_extra_calls(monkeypatch, mode, model_stops):
    raw = clarification('format_priority') if model_stops else answer(['required', 'required'])
    req, managed, registry, create, legacy = setup_endpoint(monkeypatch, [raw], mode=mode)
    req.goal = '签发约定提到 XML；归档约定提到 JSON。'
    response = TestClient(main.app, raise_server_exceptions=False).post(
        '/api/meta-agent/generate-xpert-candidate', json=req.model_dump(mode='json'))
    body = response.json()
    assert response.status_code == 422 and body['status'] == 'needs_clarification'
    assert body['planning_receipt']['resolution'] == ('model_choice' if model_stops else 'delivery_role_check')
    assert body['planning_receipt']['question_count'] == 1
    assert body['planning_receipt']['candidate_created'] is False
    assert body['planning_receipt']['automatic_resume'] is False
    assert 'proposal_id' not in body and 'candidate' not in body
    assert len(body['generation_evidence']['calls']) == 1
    assert len(managed.requests) + legacy.await_count == 1
    prompt = (legacy.await_args_list[0].args[1][-1].content if mode == 'legacy'
              else managed.requests[0]['user_prompt'])
    valid = Draft202012Validator(json.loads(prompt)['required_schema']).is_valid
    assert valid(raw) is model_stops
    assert registry.update_run.call_args.kwargs['metadata']['planning_receipt']['resolution'] == body['planning_receipt']['resolution']
    create.assert_not_called()
