// Fixture responses for reviewed cards. This function sees only the same
// isolated payload as the speaker. The host never matches Chinese text.
export function simulatedSpeech({known}){
  const refs=known.map(f=>f.ref);
  const meeting=known.find(f=>f.time);
  let line;
  if(meeting){
    const time=meeting.time.split(' · ').at(-1);
    const remark=time==='准时'?'分针才刚到正点，你也到了。':time.startsWith('迟到')?
      '约好的时候已经过了，你晚了'+time.slice(2).replaceAll(' ','')+'。路上还顺利吗？':
      '离约好的时候还有一会儿呢。';
    line=remark+(known.length>1?'你提着的灯，要不要先搁在这儿？':'');
  }else if(known[0].text.includes('报价')){
    line=known.length===1?'一包二十五，对吧？能让我先看看包装吗？':
      '二十五元我付了，这包也拿到了。能在你这儿拆吗？';
  }else{
    line='这事我能作证。我'+known.at(-1).text.replace('客人','您')+'还有哪一处要核对？';
  }
  return JSON.stringify({line,sources:meeting||known[0].text.includes('报价')?refs:refs.slice(-1)});
}
