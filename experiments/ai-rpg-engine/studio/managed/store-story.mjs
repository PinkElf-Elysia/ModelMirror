// Short offline playback. Opening lines are presented by the host separately.
export function storeStory(scene) {
  const done=scene.receipts.map(e=>e.action);
  const last=done.at(-1);
  const report=last?'你在营业簿上核过最后一项记录，'+last+'。':'你翻开营业簿，收银台和货架各有自己的开销。还没成交的报价，不能算作进账。';
  const order=scene.reasons?.[0];
  const text=order?'你翻到营业簿上第一单的位置。'+order.topic+'仍记着「'+order.result+'」。':report;
  const follow=!scene.openingSpeech?'':order?.result==='当面收款并交货'?
    '纸包的封边在柜台上方轻轻一响。顾客用拇指捏着那条细窄的银边，停下来等你示意。台面左边垫着块深色绒布，刚好够把一小叠牌摊开。\n\n':
    '顾客的目光落在包装背面那行小字上。透过玻璃，正好能看见压在封边里的一枚浅蓝色印记。两包都还摆在架上，柜台前那只找零的小碟子纹丝没动。\n\n';
  return follow+text+'\n\n<details open><summary>此刻与当班</summary><p>你站在店里核对这笔生意。</p></details>\n\n'+
    '<details><summary>位置、联络与关系</summary><p>店主在场，未登记新的联络。</p></details>\n\n'+
    '<details><summary>记忆账</summary><p>'+ (done.join('，')||'暂无新交易')+'</p></details>\n\n'+
    '<details open><summary>下一步行动</summary><p>A 核实库存　B 询问交货条件　C 查看借展约定　或自由输入。</p></details>';
}
