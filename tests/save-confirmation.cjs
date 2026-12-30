const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

function setup(saved) {
  let clock=0, serial=0, clears=0;
  const timers=new Map(), storage=new Map(), nodes={}, listeners=[], calls=[];
  if(saved) storage.set('cg_pending_expense_v3',saved);
  const values={expenseDate:'2026-12-30',expenseDescription:'Manos doces',expenseValue:'30,00',expenseCard:'1',expenseInstallments:'3',expenseDivided:'true',expenseRecurring:'false',expenseAccount:'PESSOAL',saveExpense:'',clearExpense:''};
  for(const [id,value] of Object.entries(values)) nodes[id]={id,value,disabled:false,dataset:{},style:{},textContent:'Gravar',classList:{remove(){},add(){}},setAttribute(){},removeAttribute(){},addEventListener(){},closest(s){return s==='#'+id?this:{insertAdjacentElement(_p,n){nodes[n.id]=n;}};}};
  const ctx={console,Date:class extends Date{static now(){return clock;}},crypto:{randomUUID:()=> 'test-000000000000000000000'},state:{token:'test'},
    sessionStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    setTimeout(fn,ms){const id=++serial;timers.set(id,{fn,at:clock+ms});return id;},clearTimeout:id=>timers.delete(id),
    clearExpense(){clears++;nodes.expenseDescription.value='';nodes.expenseValue.value='';},
    call(action,params){return new Promise((resolve,reject)=>calls.push({action,params,resolve,reject}));},
    MutationObserver:class{observe(){}},
    document:{documentElement:{},getElementById:id=>nodes[id]||null,createElement:()=>({style:{},setAttribute(){}}),addEventListener:(type,fn)=>listeners.push(fn)}
  };ctx.window=ctx;vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(root,'fast-save-ui.js'),'utf8'),ctx);
  const flush=async()=>{for(let i=0;i<15;i++)await Promise.resolve();};
  return {nodes,calls,storage,ctx,get clears(){return clears;},async click(){listeners[0]({target:nodes.saveExpense,preventDefault(){},stopPropagation(){},stopImmediatePropagation(){}});await flush();},async advance(ms){clock+=ms;for(const [id,t]of [...timers])if(t.at<=clock){timers.delete(id);t.fn();}await flush();},async reply(i,r){calls[i].resolve(r);await flush();},async fail(i){calls[i].reject(Error('Falha de comunicação.'));await flush();}};
}
(async()=>{
  const s=setup();await s.click();await s.click();assert.equal(s.calls.length,1);
  assert.equal(s.calls[0].params.valorTotal,'30.00');assert.equal(s.calls[0].params.nParcelas,'3');assert.equal(s.calls[0].params.divididoSN,'true');
  await s.advance(200000);assert.equal(s.clears,0);assert.equal(s.nodes.saveExpense.disabled,true);
  await s.reply(0,{ok:true,status:'CONFIRMED',linhasGeradas:1});assert.equal(s.clears,1);assert.equal(s.nodes.saveExpense.disabled,false);assert.equal(s.nodes.clearExpense.disabled,false);assert.equal(s.storage.size,0);
  const late=setup();await late.click();await late.advance(601000);assert.equal(late.nodes.saveExpense.textContent,'Verificar gravação');
  await late.reply(0,{ok:true,status:'CONFIRMED',linhasGeradas:1});assert.equal(late.clears,1);assert.equal(late.nodes.saveExpense.textContent,'✓ Gravado');
  const resume=setup();await resume.click();const saved=resume.storage.get('cg_pending_expense_v3');await resume.fail(0);await resume.advance(601000);await resume.click();
  assert.equal(resume.calls.filter(c=>c.action==='saveDespesa').length,1,'resume must never resend');
  const check=resume.calls.findLastIndex(c=>c.action==='expenseSaveStatus');await resume.reply(check,{ok:true,status:'CONFIRMED',linhasGeradas:1});assert.equal(resume.clears,1);
  const reload=setup(saved);await reload.click();assert.equal(reload.calls[0].action,'expenseSaveStatus');assert.equal(reload.calls.filter(c=>c.action==='saveDespesa').length,0);
  const legacy=setup();await legacy.click();await legacy.reply(0,{ok:true,linhasGeradas:1});assert.equal(legacy.clears,1);
  const unknown=setup();await unknown.click();await unknown.reply(0,{ok:true,status:'UNCONFIRMED'});await unknown.advance(601000);assert.equal(unknown.clears,0);assert.equal(unknown.storage.size,1);
  const logout=setup();await logout.click();logout.ctx.state.token='another';await logout.reply(0,{ok:true,status:'CONFIRMED',linhasGeradas:1});assert.equal(logout.clears,0);
  console.log('PASS: late confirmation at 200 s and 601 s; double click; resume and reload without resend; status confirmation; legacy receipt; unconfirmed preservation; session isolation; divided purchase payload.');
})().catch(e=>{console.error(e);process.exit(1);});
