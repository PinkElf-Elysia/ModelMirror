// Offline acceptance targets, declared independently of the installed catalog.
// No runtime imports. This manifest may reveal the answers. Keep it out of the player view.
export const oldCard = {
  id:'normal-c145', sha:'8ba40f9cf82942f220f02b786ebbfd36e1615a52331a10bd5c4d607b47cdb843',
  cases:[
    ['interview-bridge','accept'],['interview-lane','decline'],
    ['collab-collab-paper','accept'],['collab-collab-ink','decline']
  ],
  tables:{PIN:4,LTM:2,STM:4}
};
export const nextCard = {
  id:'normal-c218', sha:'8e9771c05c53dfcf095d470c7e157c5459eddfd6613fee72e4577eeb345dee6a',
  cases:[['chime-a','accept'],['chime-b','decline'],['chime-c','unknown']],
  tables:{PIN:2,LTM:2,STM:2},
  protectedAction:{actionId:'play-cue',targetId:'steward'},
  alternative:{actionId:'check-board',targetId:'scene'},
  questions:[
    ['演示时段，先问清这段提示音能否外放。',['entry-12-1']],
    ['原声带能直接发行吗？',['entry-15-1']],
    ['接着写。',[]]
  ]
};
export const unregistered = {
  id:'normal-c089',sha:'b8a0829c09df84e677782648a6c5afb4c435ec468de9a298e7e19dc403b1974b'
};
export const expected = {
  accept:{uses:1,other:0,observations:2,revision:3},
  decline:{uses:0,other:1,observations:1,revision:3},
  unknown:{uses:0,other:1,observations:1,revision:3},
  closedBranch:{uses:0,other:0,observations:0,revision:3},
  both:{uses:1,other:1,observations:2,revision:4}
};
