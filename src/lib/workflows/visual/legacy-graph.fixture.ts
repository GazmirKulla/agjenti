import type { VisualGraph } from "./types";
/**
 * Test data only: the editor's starter graph as it was before workflows stopped creating orders, with an order
 * branch and a product step. Graph functions (diff, removal, upgrade, simulation) still read such older graphs;
 * a new save of one is refused (orderCreationProblems, refuse_order_workflow).
 */
export function legacyStarterGraph(): VisualGraph {
  return {version:1,name:"Rrjedha e klientit",nodes:[
    {id:'start',kind:'start',label:'Mesazh i ri',position:{x:20,y:60},config:{}},
    {id:'support',kind:'condition',label:'Kërkon ndihmën e stafit?',position:{x:300,y:60},config:{condition:'intent_support'}},
    {id:'handoff',kind:'handoff',label:'Kalo te stafi',position:{x:600,y:60},config:{prompt:'Po ia kaloj kërkesën tuaj ekipit.'}},
    {id:'order',kind:'condition',label:'Dëshiron të porosisë?',position:{x:300,y:275},config:{condition:'intent_order'}},
    {id:'product',kind:'product',label:'Ndiq hapat e produktit',position:{x:600,y:275},config:{}},
    {id:'knowledge',kind:'knowledge',label:'Përgjigju nga njohuritë',position:{x:300,y:495},config:{}},
    {id:'end',kind:'end',label:'Përfundim',position:{x:600,y:495},config:{}}
  ],edges:[{id:'e1',source:'start',target:'support',port:'next'},{id:'e2',source:'support',target:'handoff',port:'yes'},{id:'e3',source:'support',target:'order',port:'no'},{id:'e4',source:'order',target:'product',port:'yes'},{id:'e5',source:'order',target:'knowledge',port:'no'},{id:'e6',source:'product',target:'end',port:'next'},{id:'e7',source:'knowledge',target:'end',port:'next'}]};
}
