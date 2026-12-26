#!/usr/bin/env node
import { initProject, openProject, PlanError } from '../src/index.js';
import { onboardText } from '../src/onboard.ts';
import { versionText } from '../src/runtime-metadata.ts';
import { registerProject, addProjectPath, removeProject, listProjects, pruneProjects, registryHome } from '../src/registry.js';
const autoRegister=async p=>{if(process.env.PLANTOOL_NO_REGISTER==='1')return;try{await registerProject(p);}catch{}};
import { createCliOutput } from '../src/cli-output.ts';
import { parse, labels, items, one } from '../src/cli-arguments.ts';
import { ticketCommand, workflowCommand } from '../src/cli-ticket-workflow.ts';
import { roadmapCommand } from '../src/cli-roadmap.ts';
import { readCommand } from '../src/cli-read.ts';
import { recordsCommand } from '../src/cli-records.ts';
import { designCommand } from '../src/cli-design.ts';
import { decisionsCommand } from '../src/cli-decisions.ts';
import { serve } from '../src/server.js';
import { guide, GUIDE_TOPICS } from '../src/guide.ts';

const usage = `plantool — Git-native planning and issue tracking

New here (agent or person)? Run: plantool agent onboard
plantool --version (or -v) prints the installed version.

Usage:
  plantool init [--name NAME] [--key KEY]
  plantool projects [list|add PATH|remove ID|KEY|PATH|prune] [--format json]
  plantool keys init [--key KEY]        set the project key and number existing tickets
  plantool keys renumber                fix duplicate KEY-n numbers (e.g. after merging branches)
  plantool status list                  show the project's configured statuses
  plantool status add NAME              add a status to an existing project
  plantool ticket create --title TITLE [--parent ID] [--description TEXT] [--status STATUS]
                     [--kind task|feature|bug] [--priority low|normal|high|urgent] [--labels A,B]
                     [--blocked-by KEYS] [--blocks KEYS] [--relates KEYS]
  plantool ticket list [--status STATUS] [--parent ID] [--format json]
  plantool ticket show ID [--format json]
  plantool ticket update ID [--title TITLE] [--status STATUS] [--description TEXT]
                     [--kind KIND] [--priority PRIORITY] [--labels A,B] [--force]
                     [--blocked-by KEYS] [--blocks KEYS] [--relates KEYS]
  plantool ticket move ID [--parent ID]
  plantool tree [ID] [--max-depth N] [--limit N] [--offset N] [--format json]
             [--fields full|row|plan] [--status A,B] [--hide A,B] [--kind A,B]
             [--ready] [--blocked] [--query TEXT] [--verbose] [--snapshot TOKEN]
  plantool timeline [--since ISO] [--until ISO] [--kind A,B] [--order asc|desc]
                 [--limit N] [--offset N] [--snapshot TOKEN] [--format json]
  plantool roadmap backfill-completion [--dry-run] [--format json]
  plantool deps [--root ID] [--include-finished] [--limit N] [--snapshot TOKEN] [--format json]
  plantool graph [--root ID] [--limit N] [--format json]
  plantool goal|plan|decision create --title TITLE [--body TEXT] [--links ID,ID]
  plantool goal|plan|decision list [--format json]
  plantool goal|plan|decision show ID [--format json]
  plantool goal|plan|decision update ID [--title T] [--status S] [--body TEXT] [--links ID,ID]
  plantool comment add TICKET_ID TEXT [--author NAME]   (author defaults to $PLANTOOL_AGENT)
  plantool comment list TICKET_ID [--format json]
  plantool relation add SOURCE_ID TARGET_ID TYPE
  plantool relation list [ID]
  plantool relation remove RELATION_ID | SOURCE_ID TARGET_ID TYPE

Agent workflow (agent name defaults to $PLANTOOL_AGENT):
  plantool next [--limit N] [--parent ID] [--format json]
  plantool claim ID [--agent NAME] [--lease MINUTES] [--force]
  plantool release ID [--agent NAME] [--force]
  plantool done ID [--note TEXT] [--agent NAME] [--force]
  plantool agent onboard                              a briefing on plantool for agents (prints only)

Code plans (components, types and contracts are maintained centrally):
  plantool component add --kind KIND --name NAME [--parent COMPONENT] [--description TEXT]
  plantool component list [--format json]
  plantool component show COMPONENT [--format json]
  plantool type set NAME --schema JSON [--description TEXT] [--dry-run]
  plantool type list [--format json]
  plantool contract set COMPONENT [--input JSON] [--output JSON] [--description TEXT] [--dry-run]
  plantool contract history COMPONENT [--format json]
  plantool contract show COMPONENT [--format json]
  plantool codeplan add TICKET_ID implements|consumes|changes COMPONENT [--requires a,b.c:type] [--provides x,y] [--stage mock|full] [--needs mock|full]
  plantool codeplan remove TICKET_ID implements|consumes|changes COMPONENT
  plantool codeplan show TICKET_ID
  plantool check [--format json]

Decisions (questions with options; options can have their own plan):
  plantool ask QUESTION [--parent ID] [--options "A;B"] [--criteria "Speed:3,Cost:1"] [--blocks ID,ID]
           [--owner human|agent] [--reversible|--irreversible] [--decide-by DATE] [--why TEXT]
  plantool option add DECISION --title T [--pros "a;b"] [--cons "a;b"] [--risks "a;b"] [--size m] [--why TEXT]
  plantool option score OPTION criterion=0..5 ...
  plantool criteria DECISION "Speed:3, Cost:1"
  plantool decide DECISION               show options, scores, effort and the suggestion
  plantool recommend DECISION OPTION --why TEXT
  plantool decide DECISION OPTION --why TEXT   |   plantool decide DECISION --reopen
  plantool decisions [--all]             open decisions; '?' = a person has to decide

Metadata (plantool fields [KIND] lists what each kind supports):
  ticket create/update also take --why TEXT --accept "a;b" --files a,b --size xs|s|m|l|xl --assume "a;b"
     --refs a,b --risks "a;b" --evaluation --steps "a;b" --expected T --actual T --environment T --set name=value
  plantool ticket update ID --add-accept "c"     plantool ticket check ID N [--unmet]
     --todo "a;b" lists the steps; plantool ticket update ID --add-todo "c"; plantool ticket todo ID N [--undone] ticks one; --text "…" renames one
  plantool which PATH                    tickets that plan or changed a file/folder
  plantool done ID --note T [--verified T] [--files | --commit SHA | --changed a,b]   records the outcome

Start and method:
  plantool new "What you want to build" [--why TEXT]   top ticket + product checklist (goal, platform, stack, ...)
  plantool guide [setup|decisions|blueprints|checklists|metadata|workflow|contracts]   the planning method for agents

Blueprints (what is expected of a ticket of a kind, like an issue template):
  plantool blueprint list [--format json]
  plantool blueprint show KIND                          task | feature | bug | decision
  plantool blueprint status TICKET                      expected fields of this ticket, filled or missing
  plantool blueprint check                              open tickets that lack what their blueprint expects
  plantool blueprint expect KIND FIELD [--hint TEXT] [--optional|--required] [--leaf] [--before FIELD]
                                                    add or change a section; a new name becomes a project field
                                                    ([--type text|list|number|bool|enum] [--values a,b] [--label TEXT])
  plantool blueprint drop KIND FIELD                    stop expecting a section
  plantool blueprint template KIND --text TEXT | --file PATH | --clear   the description new tickets start with
  plantool blueprint reset KIND                         back to the built-in blueprint
  plantool blueprint init KIND                          copy into .plan/blueprints/ to edit the file directly

Checklists (what a kind of thing really needs; they expand a ticket into its parts):
  plantool checklist list [--format json]
  plantool checklist show NAME [--format json]
  plantool checklist suggest TICKET                     checklists that fit the ticket
  plantool checklist attach TICKET NAME                 put the checklist on the ticket without creating tickets
  plantool checklist apply TICKET NAME [--only a,b] [--optional] [--dry-run]
                                                    create child tickets for the items that are work of their own
  plantool checklist answer TICKET ITEM --note TEXT     the item is answered on the ticket itself (unanswer removes it)
  plantool checklist status TICKET [--format json]      which items are planned, done, skipped or missing
  plantool checklist skip TICKET ITEM --reason TEXT     record that an item does not apply
  plantool checklist unskip TICKET ITEM
  plantool checklist check [--format json]              missing items and tickets that look like a checklist
  plantool checklist init NAME [--from BUILTIN]         copy a checklist into .plan/checklists/ to customise it

COMPONENT is a qualified name (UserService.getUser), a unique short name or an ID.
Schemas: full JSON Schema subset or shorthand, e.g. '{"userId":"string","nick":"string?","tags":"string[]","owner":"User"}'.

  plantool search QUERY [--mode keyword|semantic|hybrid] [--type ticket,comment,goal,plan,decision] [--limit N] [--offset N] [--format json]
  plantool similar TICKET|--text TEXT [--limit N] [--strength Z] [--format json]   tickets that look alike, or close to a new idea (needs the semantic index)
  plantool index [status|update|rebuild] [--format json]              local semantic index in ~/.plan/cache (optional)
  plantool context ID [--budget BYTES] [--format json]
  plantool validate [--format json]
  plantool serve [--port N] [--open]   all registered projects, from any directory (default: 127.0.0.1:4000)
  plantool mcp --agent NAME            MCP server over stdio for this project: next, claim, done and notes as the named agent

All commands operate on the nearest project-local .plan/ directory. Ticket IDs can be given as UUIDs or keys such as PM-42.`;

async function main(argv) {
  let out=createCliOutput();
  if(argv[0]==='--version'||argv[0]==='-v'||argv[0]==='-V'||argv[0]==='version'){console.log(versionText());return;}
  if(argv.includes('--help')||argv[0]==='-h'||argv[0]==='help'||!argv.length){console.log(usage);return;}
  const [command,sub,...rest]=argv;
  if(command==='init'){const {opts}=parse([sub,...rest].filter(Boolean));const c=await initProject({name:opts.name,key:opts.key});await autoRegister(await openProject());out(`Initialized ${c.name} (${c.key}) at .plan/`);return;}
  if(command==='mcp'){const {opts}=parse([sub,...rest].filter(Boolean));const agent=opts.agent??process.env.PLANTOOL_AGENT;if(!agent){console.error('plantool mcp needs an agent name: plantool mcp --agent NAME (or set PLANTOOL_AGENT)');process.exitCode=2;return;}const {serveMcp}=await import('../src/mcp.js');await serveMcp({cwd:process.cwd(),agent});return;}
  if(command==='serve'){const {opts}=parse([sub,...rest].filter(Boolean));const s=await serve({port:opts.port===undefined?4000:Number(opts.port),open:!!opts.open,register:process.env.PLANTOOL_NO_REGISTER!=='1'});const n=(await listProjects()).length;console.log(`plantool is serving ${n} registered project${n===1?'':'s'}${s.project?` (opened in ${s.project.config.name})`:''} at ${s.url}`);console.log('Press Ctrl-C to stop.');await new Promise(resolve=>s.server.once('close',resolve));return;}
  if(command==='projects'){const parsed=parse([sub,...rest].filter(x=>x!==undefined));const opts=parsed.opts;const action=parsed.positional[0]??'list';const positional=parsed.positional.slice(1);
    if(action==='list'){const all=await listProjects();if(opts.format==='json'){out(all,'json');return;}if(!all.length){console.log(`No projects registered yet (${registryHome()}). Run plantool init or any plantool command inside a project, or plantool projects add PATH.`);return;}for(const x of all)console.log(`${(x.key??'').padEnd(8)}  ${x.name.padEnd(28)}  ${x.available?'':'[missing] '}${x.root}`);return;}
    if(action==='add'){const e=await addProjectPath(positional[0]??'.');out(`Registered ${e.name} (${e.key}) at ${e.root}`);return;}
    if(action==='remove'){if(!positional[0])throw new Error('Usage: plantool projects remove ID|KEY|PATH');const e=await removeProject(positional[0]);out(`Removed ${e.name} (${e.key}) from the registry; no files were changed.`);return;}
    if(action==='prune'){const gone=await pruneProjects();out(gone.length?`Removed ${gone.length} missing project(s) from the registry.`:'Nothing to prune.');return;}
    throw new Error(`Unknown projects command: ${action}`);}
  if(command==='guide'){const text=guide(sub);if(!text)throw new Error(`Unknown guide topic: ${sub}. Topics: ${GUIDE_TOPICS.join(', ')}`);console.log(text);return;}
  if(command==='agent'&&sub==='onboard'){console.log(onboardText());return;}
  const project=await openProject();out=createCliOutput(project.key);await autoRegister(project);
  if(command==='status'&&sub==='list') {const {opts}=parse(rest);out(project.config.statuses,opts.format);return;}
  if(command==='status'&&sub==='add') {const {opts,positional}=parse(rest),name=positional[0]?.trim();if(!name)throw new Error('Usage: plantool status add NAME');if(project.config.statuses.includes(name)){out(opts.format==='json'?{added:false,statuses:project.config.statuses}:`Status already configured: ${name}`,opts.format);return;}const statuses=[...project.config.statuses];const at=name==='in_planning'?Math.max(0,statuses.indexOf('todo')+1):statuses.length;statuses.splice(at,0,name);await project.saveConfig({...project.config,statuses});out(opts.format==='json'?{added:true,statuses}:`Added status ${name}. Existing tickets were not changed.`,opts.format);return;}
  if(command==='ticket'&&await ticketCommand(project,sub,rest,out))return;
  if(await roadmapCommand(project,command,sub,rest,out))return;
  if(await recordsCommand(project,command,sub,rest,out))return;
  if(await workflowCommand(project,command,[sub,...rest].filter(Boolean),out))return;
  if(await designCommand(project,command,sub,rest,out))return;
  if(await readCommand(project,command,sub,rest,out))return;
  if(await decisionsCommand(project,command,sub,rest,out))return;
  if(command==='blueprint') {const {opts,positional}=parse(rest);const fmt=opts.format;
    if(sub==='list'||sub===undefined){const all=await project.blueprints.list();if(fmt==='json'){out(all,'json');return;}for(const b of all)console.log(`${b.kind.padEnd(9)} expects ${b.expects.join(', ')}${b.optional.length?'; optional '+b.optional.join(', '):''}${b.template?'; has a description template':''}${b.source==='project'?'  [project]':''}`);return;}
    if(sub==='show'){const b=await project.blueprints.get(positional[0]);if(fmt==='json'){out(b,'json');return;}console.log(`${b.kind} — ${b.title??''}${b.source==='project'?'  [project]':''}\n${b.description??''}\n`);for(const e of b.expects)console.log(`  ${e.field.padEnd(13)} ${e.optional?'optional':'expected'}${e.when==='leaf'?' (tickets without children)':''}  ${e.hint??''}`);if(b.template)console.log(`\nDescription template:\n${b.template}`);return;}
    if(sub==='status'){const e=await project.blueprints.expected(positional[0]);if(fmt==='json'){out(e,'json');return;}if(!e.blueprint){console.log(`No blueprint for kind ${e.kind}.`);return;}console.log(`Blueprint ${e.kind}`);for(const i of e.items)console.log(`  ${i.filled?'✓':i.optional?'–':'○'} ${i.field.padEnd(13)} ${i.filled?'':i.optional?'optional, empty: ':'missing: '}${i.filled?'':i.hint+'  ['+i.flag+']'}`);return;}
    if(sub==='check'){const rows=await project.blueprints.check();if(fmt==='json'){out(rows,'json');return;}console.log(rows.length?rows.map(r=>`! ${r.key??r.ticketId} (${r.kind}) "${r.title}" lacks ${r.missing.join(', ')}`).join('\n'):'Every open ticket has what its blueprint expects.');return;}
    if(sub==='init'){const r=await project.blueprints.init(positional[0]);out(fmt==='json'?r:`Wrote ${r.file}; edit expects and template to fit this project.`,fmt);return;}
    const sections=b=>b.expects.map(e=>`  ${e.field.padEnd(13)} ${e.optional?'optional':'expected'}${e.leaf?' (tickets without children)':''}  ${e.hint}`).join('\n');
    if(sub==='expect'){if(!positional[1])throw new Error('Usage: plantool blueprint expect KIND FIELD [--hint TEXT] [--optional|--required] [--leaf] [--before FIELD] [--type text|list|number|bool|enum] [--values a,b] [--label TEXT]');const r=await project.blueprints.expect(positional[0],positional[1],{hint:one(opts.hint),optional:opts.optional?true:opts.required?false:undefined,leaf:opts.leaf?true:undefined,before:one(opts.before),type:one(opts.type),values:labels(opts.values),label:one(opts.label)});if(fmt==='json'){out(r,'json');return;}console.log(`${r.created?`Created the project field ${positional[1]}. `:''}A ${r.kind} now has these sections:\n${sections(r)}`);return;}
    if(sub==='drop'){if(!positional[1])throw new Error('Usage: plantool blueprint drop KIND FIELD');const r=await project.blueprints.drop(positional[0],positional[1]);if(fmt==='json'){out(r,'json');return;}console.log(`A ${r.kind} now has these sections:\n${sections(r)}`);return;}
    if(sub==='template'){const {readFile}=await import('node:fs/promises');const text=opts.clear?'':opts.file!==undefined&&opts.file!==true?await readFile(one(opts.file),'utf8'):one(opts.text);if(text===undefined)throw new Error('Usage: plantool blueprint template KIND --text TEXT | --file PATH | --clear');const r=await project.blueprints.save(positional[0],{template:text});if(fmt==='json'){out(r,'json');return;}console.log(r.template?`New ${r.kind} tickets start with this description:\n${r.template}`:`New ${r.kind} tickets start with an empty description.`);return;}
    if(sub==='reset'){const r=await project.blueprints.reset(positional[0]);if(fmt==='json'){out(r,'json');return;}console.log(r.reset?`The built-in ${r.kind} blueprint applies again.`:`The ${r.kind} blueprint was not changed in this project; nothing to reset.`);return;}
    throw new Error('Usage: plantool blueprint list|show KIND|status TICKET|check|init KIND|expect KIND FIELD|drop KIND FIELD|template KIND|reset KIND');}
  if(command==='checklist') {const {opts,positional}=parse(rest);const fmt=opts.format;const icon={done:'✓',planned:'•',answered:'✓',skipped:'–',cancelled:'×',open:'○'};
    const statusText=c=>{if(!c.checklist)return 'No checklist on this ticket. Try: plantool checklist suggest '+positional[0];const lines=[`Checklist ${c.checklist.name}${c.checklist.title?' ('+c.checklist.title+')':''}`];for(const i of c.items)lines.push(`  ${icon[i.state]} ${i.id.padEnd(18)} ${i.title}${i.optional?' (optional)':''}${i.ticket?'  → '+(i.ticket.key??i.ticket.id):''}${i.reason?'  — skipped: '+i.reason:''}${i.answer?'  — on the ticket: '+i.answer:''}`);if(c.missing.length)lines.push(`Missing: ${c.missing.join(', ')}`);if(c.undecided.length)lines.push(`Undecided optional items: ${c.undecided.join(', ')} (apply with --only, or skip with a reason)`);return lines.join('\n');};
    if(sub==='list'){const all=await project.checklists.list();if(fmt==='json'){out(all,'json');return;}for(const b of all)console.log(`${b.name.padEnd(14)} ${String(b.items).padStart(2)} items  ${b.source==='project'?'[project] ':''}${b.description}${b.extends?' (extends '+b.extends+')':''}`);return;}
    if(sub==='show'){const b=await project.checklists.get(positional[0]);if(fmt==='json'){out(b,'json');return;}console.log(`${b.name} — ${b.title??''}\n${b.description??''}\n`);for(const i of b.items)console.log(`  ${i.id.padEnd(18)} ${i.title}${i.optional?' (optional)':''}${i.from!==b.name?'  [from '+i.from+']':''}`);return;}
    if(sub==='suggest'){const s=await project.checklists.suggest(positional[0]);if(fmt==='json'){out(s,'json');return;}console.log(s.length?s.map(x=>`${x.name}  (${x.title})`).join('\n'):'No checklist matches this ticket. See plantool checklist list.');return;}
    if(sub==='apply'){const r=await project.checklists.apply(positional[0],positional[1],{only:opts.only?labels(opts.only):undefined,includeOptional:!!opts.optional,dryRun:!!opts['dry-run']});if(fmt==='json'){out(r,'json');return;}if(opts['dry-run']){console.log(r.create.length?`Would create ${r.create.length} child ticket(s):\n`+r.create.map(c=>`  ${c.item.padEnd(18)} ${c.title}${c.optional?' (optional)':''}`).join('\n'):'Nothing to create; all chosen items are covered.');return;}console.log(r.created.length?`Created ${r.created.length} child ticket(s):\n`+r.created.map(c=>`  ${c.key??c.id}  ${c.title}`).join('\n'):'Nothing to create; all chosen items are covered.');if(r.coverage.undecided.length)console.log(`Undecided optional items: ${r.coverage.undecided.join(', ')}`);return;}
    if(sub==='attach'){const r=await project.checklists.apply(positional[0],positional[1],{only:[]});if(fmt==='json'){out(r,'json');return;}console.log(statusText(r.coverage));return;}
    if(sub==='answer'||sub==='unanswer'){const c=await project.checklists.answer(positional[0],positional[1],sub==='unanswer'?null:(opts.note??''));if(fmt==='json'){out(c,'json');return;}console.log(statusText(c));return;}
    if(sub==='status'){const c=await project.checklists.coverage(positional[0]);if(fmt==='json'){out(c,'json');return;}console.log(statusText(c));return;}
    if(sub==='skip'||sub==='unskip'){const c=await project.checklists.skip(positional[0],positional[1],sub==='unskip'?null:opts.reason);if(fmt==='json'){out(c,'json');return;}console.log(statusText(c));return;}
    if(sub==='check'){const w=await project.checklists.check();if(fmt==='json'){out(w,'json');return;}console.log(w.length?w.map(x=>`! ${x.message}`).join('\n'):'All checklist items are covered.');return;}
    if(sub==='init'){const r=await project.checklists.init(positional[0],{from:opts.from});out(fmt==='json'?r:`Wrote ${r.file}; edit it to fit this project.`,fmt);return;}
    throw new Error('Usage: plantool checklist list|show|suggest|apply|status|skip|unskip|check|init');}
  if(command==='keys'&&['init','renumber'].includes(sub)) {const {opts}=parse(rest);const r=sub==='init'?await project.keys.init({key:opts.key}):await project.keys.renumber();if(opts.format==='json'){out(r,'json');return;}if(sub==='init')console.log(`Project key ${r.key}; numbered ${r.assigned} of ${r.total} tickets.`);else{for(const c of r.changed)console.log(`${c.from} -> ${c.to}  ${c.id}`);console.log(r.changed.length?`Renumbered ${r.changed.length} ticket(s).`:'No duplicate keys.');}return;}
  throw new Error(`Unknown command: ${command}\n\n${usage}`);
}
try { await main(process.argv.slice(2)); }
catch(error){console.error(JSON.stringify({error:error.message,code:error.code??'USAGE_ERROR',details:error.details??{}},null,2));process.exitCode=error instanceof PlanError?1:2;}
