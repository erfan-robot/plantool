// Shared strict TypeScript helpers for regression fixtures. Invalid values
// cross a deliberately named boundary only in negative-validation tests.
import assert from "node:assert/strict";
import type {Ticket, RelationType} from "../src/planning-types.ts";
import type {RelationshipRecord} from "../src/comment-relation-api.ts";
export function present<T>(value:T|null|undefined, description="Expected fixture value"):T {
  assert.ok(value!==undefined&&value!==null,description);
  return value;
}
export function malformed<T>(value:unknown):T {
  // The domain validator, not the compiler, must reject these test cases.
  return value as T;
}
const timestamp="2026-01-01T00:00:00.000Z";
export function graphTicket(id:string,patch:Partial<Ticket>={}):Ticket {
  return {schemaVersion:1,id,title:id,kind:"task",description:"",status:"todo",priority:"normal",labels:[],properties:{},parentId:null,createdAt:timestamp,updatedAt:timestamp,...patch};
}
export function graphEdge(sourceId:string,targetId:string,type:RelationType="blocks"):RelationshipRecord {
  return {schemaVersion:1,id:sourceId+"-"+targetId,sourceId,targetId,type,createdAt:timestamp};
}
