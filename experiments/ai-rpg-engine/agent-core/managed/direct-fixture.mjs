import {directVersion} from './direct-pack.mjs';
export const neutral={
  format:directVersion,id:'reading',version:'a',label:'读书会',opening:'我在阅览室等候。',
  actor:{id:'reader',name:'读者',voice:'说话简洁，先倾听。'},scope:'只读一段',ask:'征询读者',
  accepted:'愿意朗读一段。',declined:'今天想自己看。',timing:'free',
  steps:{
    other:{id:'quiet',label:'独自阅读',example:'我自己读。'},
    end:{id:'exit',label:'离场',example:'我先走。'},
    perform:{id:'read',label:'共同朗读',example:'一起读一段。',observed:'两人合读一段。'},
    start:{id:'begin',label:'入场',example:'进门。'},
    inform:{id:'invite',label:'邀请朗读',example:'请她一起读。',observed:'听到朗读邀请。'}
  },cases:[{id:'first',label:'午后',at:810,answer:'accept'}]
};
