import test from "node:test";
import assert from "node:assert/strict";
import * as publicApi from "../src/index.ts";
import {FIELD_DEFS,customFields,validateFields,fieldWarnings,fieldsFor} from "../src/fields.ts";

test("typed field definitions retain canonical identity and project custom rules",()=>{
  assert.equal(publicApi.FIELD_DEFS,FIELD_DEFS);
  assert.equal(publicApi.validateFields,validateFields);
  assert.ok(Object.isFrozen(FIELD_DEFS));
  const config={fields:[{name:"platform",type:"enum",values:["web","mobile"],kinds:["feature"]},{name:"effort",type:"number",label:"Effort"}]};
  const feature={kind:"feature",why:"Test",acceptance:[{text:"tested",met:false}],properties:{platform:"web",effort:2}};
  assert.doesNotThrow(()=>validateFields(feature,config));assert.deepEqual(fieldWarnings(feature,config),[]);
  assert.deepEqual(fieldWarnings({...feature,kind:"task"},config),["properties.platform"]);
  assert.ok(fieldsFor("feature",config).some(f=>f.name==="platform"&&f.custom&&f.label==="platform"));
  assert.ok(!fieldsFor("task",config).some(f=>f.name==="platform"));
  assert.equal(customFields(config)[1].label,"Effort");
  for(const ticket of [{...feature,properties:{platform:"bad"}},{...feature,properties:{effort:NaN}},{...feature,acceptance:[{text:" ",met:true}]}]){
    assert.throws(()=>validateFields(ticket,config),{code:"VALIDATION"});
  }
  assert.throws(()=>customFields({fields:[{name:"why",type:"text"}]}),{code:"VALIDATION"});
  assert.throws(()=>customFields({fields:[{name:"platform",type:"enum",values:[]}]}),{code:"VALIDATION"});
  assert.throws(()=>customFields({fields:[{name:"featureOnly",type:"text",kinds:42}]}),{code:"VALIDATION"});
  assert.throws(()=>customFields({fields:[{name:"featureOnly",type:"text",label:true}]}),{code:"VALIDATION"});
});
