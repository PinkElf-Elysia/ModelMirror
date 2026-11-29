import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {SummaryV2Chat} from './CultivationChat';
import {useState} from 'react';
import {MemoryContext} from '../../../experiments/ai-rpg-engine/card-replica/src/memory-composition';
import type {Session} from '../../../experiments/ai-rpg-engine/card-replica/src/session-client';
import AutoSummaryDialog from '../../../experiments/ai-rpg-engine/card-replica/src/auto-summary-dialog';
import {summaryPath, type SummarySession} from './rpgSummaryV2';

const id = 'c9fcc1d8-7ca0-4559-8864-5d7994c65ada';
const model = 'google/gemini-3.8-flash';
const opening: SummarySession = {
  id, revision: 0, sequence: 0, enabled: false, blocked: false, model,
  memory: false, entryCount: 0, large: '', covered: 0, turns: [],
};

function renderDialog(session: SummarySession) {
  const change = vi.fn(async () => true);
  const loadModels = async () => [{value: model, label: 'Gemini'}];
  function Harness() {
    const [open, setOpen] = useState(true);
    return open ? <AutoSummaryDialog session={session} loadModels={loadModels} busy={false} locked={false} error="" close={() => setOpen(false)} change={change}/> : null;
  }
  render(<Harness/>);
  return change;
}

const dialogMethods = ['showModal', 'close'] as const;
const originalMethods = dialogMethods.map(name => Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name));

beforeEach(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {configurable: true, value(this: HTMLDialogElement) {this.open = true;}},
    close: {configurable: true, value(this: HTMLDialogElement) {this.open = false;}},
  });
});

afterEach(() => {
  dialogMethods.forEach((name, index) => {
    const original = originalMethods[index];
    if (original) Object.defineProperty(HTMLDialogElement.prototype, name, original);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  });
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('opens v2 in the chat, links to the supplied help, and enables summaries only on save', async () => {
  const change = renderDialog(opening);
  const modal = within(await screen.findByRole('dialog', {name: '自动总结'}));
  expect(modal.getByRole('link', {name: '帮助'})).toHaveAttribute('href', 'https://afengy.cash/docs/auto-summary.html?lang=zh-Hans');
  expect(modal.getByRole('switch')).not.toBeChecked();
  expect(modal.getByText('暂无小总结内容')).toBeVisible();
  expect(modal.getByRole('button', {name: '重新生成大总结'})).toBeDisabled();
  expect(modal.getByRole('button', {name: /^保存$/})).toBeDisabled();
  fireEvent.click(modal.getByRole('switch'));
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(modal.getByRole('button', {name: /^保存$/}));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(change).toHaveBeenCalledWith({action: 'settings', enabled: true, model});
});

it('shows the latest five small summaries and sends an edited large summary with settings', async () => {
  const populated: SummarySession = {
    ...opening, revision: 8, sequence: 6, enabled: true, large: '原大总结', covered: 4,
    turns: Array.from({length: 6}, (_, index) => ({
      id: index + 1, input: '行动', raw: '剧情', small: '小结记录 ' + (index + 1),
    })),
  };
  const change = renderDialog(populated);
  const modal = within(await screen.findByRole('dialog', {name: '自动总结'}));
  expect(modal.queryByText('小结记录 1')).not.toBeInTheDocument();
  expect(modal.getByRole('list')).toBeVisible();
  expect(modal.getAllByRole('listitem')).toHaveLength(5);
  fireEvent.click(modal.getAllByRole('button', {name: /^展开$/})[0]);
  expect(modal.getByText('小结记录 2')).toBeVisible();
  fireEvent.change(modal.getByRole('textbox', {name: '大总结内容'}), {target: {value: '已编辑的大总结'}});
  fireEvent.click(modal.getByRole('button', {name: /^保存$/}));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(change).toHaveBeenCalledWith({
    action: 'settings', enabled: true, model, large: '已编辑的大总结',
  });
});

it('returns an old summary creation URL to the normal card instead of opening a separate lobby', async () => {
  render(<MemoryRouter initialEntries={[summaryPath('earth')]}><Routes>
    <Route path="/rpg/:cardId/chat/summary/:id" element={<SummaryV2Chat/>}/>
    <Route path="/rpg/earth" element={<h1>地球 OL 角色与会话</h1>}/>
  </Routes></MemoryRouter>);
  expect(await screen.findByRole('heading', {name:'地球 OL 角色与会话'})).toBeVisible();
});

it('shows missing coverage and ties consent to only the reviewed input and snapshot', async () => {
  const review=vi.fn(),fetcher=vi.fn(async () => Response.json({
    previewHash:'a'.repeat(64),timeline:{selectedTurns:[4,5],importedCount:0,largeThrough:0,smallTurns:[1,3],gaps:[2],missingImported:0},
    entries:[{id:'clock',version:3}],scanFrom:1,scanThrough:5,estimatedInputTokens:100,inputByteUpperBound:300,stages:['story','round-summary-small'],
    contextLength:8192,outputReserved:1024,capacityError:null,
  }));
  vi.stubGlobal('fetch',fetcher);
  const session={id,revision:5,memoryComposition:{summaryTail:1,fullHistory:false}} as Session;
  render(<MemoryContext session={session} input="中性行动" close={()=>{}} review={review} changed={async()=>{}}/>);
  expect(await screen.findByText('4、5')).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('2');
  expect(screen.getByText('clock（修订 3）')).toBeVisible();
  expect(review).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'本次同意省略并返回输入框'}));
  expect(review).toHaveBeenCalledWith({input:'中性行动',previewHash:'a'.repeat(64),omitGaps:true});
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0]).toEqual([expect.stringContaining('/memory-composition/preview'),expect.anything()]);
});

it.each(['earth','god','cultivation'])('preserves the retired %s URL without opening or creating a session', async card => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch',fetcher);
  render(<MemoryRouter initialEntries={['/rpg/'+card+'/chat/summary/'+id]}><Routes>
    <Route path="/rpg/:cardId/chat/summary/:id" element={<SummaryV2Chat/>}/>
  </Routes></MemoryRouter>);
  expect(await screen.findByRole('link')).toHaveAttribute('href','/rpg/'+card);
  expect(fetcher).not.toHaveBeenCalled();
});
