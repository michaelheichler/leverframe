import type { RoutingNoticePatchOutcome } from './patch-transforms-routing-notice.js';
import { findBalancedBlockEnd } from './patch-transforms-picker.js';

const AGENT_CALL = /async function [\w$]+\(\{agentInput:[\w$]+,toolUseContext:[\w$]+,modsCall:[\w$]+,isParentRestored:[\w$]+=!1,parentSignal:[\w$]+,canUseTool:[\w$]+,assistantMessage:[\w$]+,onProgress:(?<notify>[\w$]+),timing:[\w$]+,enclosingToolUseId:[\w$]+\}\)\{let\{subagent_type:/g;
const SELECTED_MODEL = /let (?<facts>[\w$]+)=await [\w$]+\(\{agentDefinition:(?<agent>[\w$]+),model:[\w$]+,toolUseContext:[\w$]+,run:"spawn",detached:/g;
const LAUNCH_TELEMETRY = /\("tengu_agent_tool_selected",\{agent_type:[\w$]+,model:[\w$]+\((?<model>[\w$]+)\),[^{}]*?subagent_effort:[\w$]+\((?<controls>[\w$]+)\?\.subagentEffort\)/g;
const LAUNCH = /let ([\w$]+)=[\w$]+\(\);[\w$]+\.spawnedSubagent=\1;/g;
const RESUME_SELECTION = /let\{admitted:\{backgroundAdmission:[\w$]+,runInline:[\w$]+,awaitedByMainTurn:[\w$]+,uiDescription:(?<description>[\w$]+)\},[^;{}]*?selectedAgent:(?<agent>[\w$]+),requestedModel:[\w$]+,modelFacts:(?<facts>[\w$]+),resumedPickedEffortModel:[\w$]+,modelMove:[\w$]+,costControls:(?<controls>[\w$]+),[^;{}]*?\}=[\w$]+,(?<model>[\w$]+)=\k<facts>\.model,/g;
const MODULE_BOUNDARY = '\n/*__LEVERFRAME_CLAUDE_MODULE_BOUNDARY__*/\n';

function unique(source: string, pattern: RegExp): RegExpExecArray | undefined {
  const matches = [...source.matchAll(pattern)];
  return matches.length === 1 ? matches[0] : undefined;
}

function indicators(content: string, status: 'OK' | 'SKIP' | 'FAIL', extra?: string): RoutingNoticePatchOutcome {
  return {
    content,
    results: ['PATCH 10: routing notice', 'PATCH 10d: agent description indicator']
      .map(name => ({ name, status, ...(extra === undefined ? {} : { extra }) })),
  };
}

function launchSite(source: string, call: RegExpExecArray) {
  const bodyStart = call.index + call[0].indexOf('){') + 2;
  const bodyEnd = findBalancedBlockEnd(source, bodyStart);
  const body = source.slice(bodyStart, bodyEnd);
  if (bodyEnd === undefined || body.includes(MODULE_BOUNDARY)) return undefined;
  const selected = unique(body, SELECTED_MODEL);
  const telemetry = unique(body, LAUNCH_TELEMETRY);
  const launch = unique(body, LAUNCH);
  if (!selected?.groups || !telemetry?.groups || !launch || selected.index >= telemetry.index || telemetry.index >= launch.index) {
    return undefined;
  }
  const { facts, agent } = selected.groups;
  const { model, controls } = telemetry.groups;
  const runner = unique(body, /(?<config>[\w$]+)=\{agentDefinition:[\w$]+,promptMessages:[\w$]+,turnPrompt:[\w$]+,toolUseContext:[\w$]+,/g);
  if (!runner?.groups || runner.index <= telemetry.index || runner.index >= launch.index) return undefined;
  const configStart = runner.index + runner[0].indexOf('{') + 1;
  const configEnd = findBalancedBlockEnd(body, configStart);
  if (configEnd === undefined || configEnd >= launch.index) return undefined;
  const config = body.slice(configStart, configEnd);
  const description = unique(config, /,description:([\w$]+),preserveToolUseResults:/g)?.[1];
  if (!description || !config.includes(',modelFacts:' + facts + ',effort:')
    || !body.slice(selected.index, telemetry.index).includes('),' + model + '=' + facts + '.model;')) return undefined;

  return {
    at: bodyStart + launch.index + launch[0].length,
    description, model, controls, agent, config: runner.groups['config']!, notify: call.groups!['notify']!,
  };
}

function resumeSite(source: string, selection: RegExpExecArray) {
  const { description, model, controls, agent } = selection.groups!;
  const moduleEnd = source.indexOf(MODULE_BOUNDARY, selection.index);
  const rest = source.slice(selection.index + selection[0].length, moduleEnd === -1 ? undefined : moduleEnd);
  const row = unique(rest, /let [\w$]+=\{outputFileReadable:[\w$]+\([\w$]+\([\w$]+\)\),agentId:[\w$]+,ownerAgentId:/g);
  if (!row) return undefined;
  const rowStart = row.index + row[0].indexOf('{') + 1;
  const rowEnd = findBalancedBlockEnd(rest, rowStart);
  if (rowEnd === undefined) return undefined;
  const config = rest.slice(rowStart, rowEnd);
  if (!config.includes(',description:' + description + ',prompt:')
    || !config.includes(',model:' + model + ',selectedAgent:' + agent + ',taskRegistry:')) return undefined;
  const rowOffset = selection.index + selection[0].length + row.index;
  const end = '/*ccpatch:agent-routing:resume:end*/';
  const priorBlock = source.lastIndexOf('/*ccpatch:agent-routing:resume*/', rowOffset);
  const at = priorBlock >= selection.index && source.slice(rowOffset - end.length, rowOffset) === end
    ? priorBlock : rowOffset;
  return { at, description, model, controls };
}

function annotation(site: { description: string; model: string; controls: string }, displays: Record<string, string>): string {
  const table = JSON.stringify(JSON.stringify(displays).replaceAll('/', '\\u002f'));
  return 'let __lfAgentModel=String(' + site.model + '),__lfAgentKey=__lfAgentModel.trim().toLowerCase(),'
    + '__lfAgentLabels=Object.assign(Object.create(null),JSON.parse(' + table + ')),'
    + '__lfAgentDisplay=__lfAgentLabels[__lfAgentKey]??'
    + '__lfAgentLabels[__lfAgentKey.replace(/(?:\\[(?:default|maximum|1m)\\])+$/i,"")]??__lfAgentModel,'
    + '__lfAgentEffort=String(' + site.controls + '?.subagentEffort??"unspecified");'
    + site.description + '=String(' + site.description + '??"").replace(/ \\u00b7 \\[Model: .*? \\u00b7 Effort: [^\\]]*\\]$/,"")'
    + '+" \\u00b7 [Model: "+__lfAgentDisplay+" \\u00b7 Effort: "+__lfAgentEffort+"]";';
}

function update(source: string, at: number, name: 'launch' | 'resume', code: string): string | undefined {
  const start = '/*ccpatch:agent-routing:' + name + '*/';
  const end = '/*ccpatch:agent-routing:' + name + ':end*/';
  const existing = source.indexOf(start);
  const close = source.indexOf(end);
  const hasBlock = existing !== -1 || close !== -1;
  if (hasBlock) {
    const blockStart = at + start.length;
    if (existing !== at || close <= blockStart || source[blockStart] !== '{'
      || findBalancedBlockEnd(source, blockStart + 1) !== close - 1
      || source.indexOf(start, blockStart) !== -1 || source.indexOf(end, close + end.length) !== -1) return undefined;
  }
  return source.slice(0, at) + start + '{' + code + '}' + end
    + source.slice(hasBlock ? close + end.length : at);
}

export function applyAgentRoutingIndicators(
  source: string,
  displays: Record<string, string>,
): RoutingNoticePatchOutcome | undefined {
  const calls = [...source.matchAll(AGENT_CALL)];
  const marked = source.includes('/*ccpatch:agent-routing:');
  if (calls.length === 0 && !marked) return undefined;
  const launch = calls.length === 1 ? launchSite(source, calls[0]!) : undefined;
  const selection = unique(source, RESUME_SELECTION);
  const resume = selection && resumeSite(source, selection);
  if (!launch || !resume || launch.at === resume.at) {
    return indicators(source, 'FAIL', 'Agent launch or resume display bindings are missing or ambiguous');
  }
  const fresh = annotation(launch, displays) + launch.config + '.description=' + launch.description + ';'
    + 'const __lfAgentSegments=[{text:"Agent "},{text:String(' + launch.agent + '.agentType),color:"suggestion",bold:!0},'
    + '{text:" \\u00b7 Model "},{text:__lfAgentDisplay,color:"suggestion",bold:!0},'
    + '{text:" \\u00b7 Effort "},{text:__lfAgentEffort,color:"success",bold:!0}];'
    + launch.notify + '?.({type:"notification",notification:{key:"leverframe-routing-success-"+Date.now()+"-"+Math.random(),'
    + 'text:__lfAgentSegments.map(segment=>segment.text).join(""),segments:__lfAgentSegments,priority:"high",timeoutMs:1e4}});';
  const edits = [
    { ...launch, name: 'launch' as const, code: fresh },
    { ...resume, name: 'resume' as const, code: annotation(resume, displays) },
  ].sort((a, b) => b.at - a.at);
  let content = source;
  for (const { at, name, code } of edits) {
    const patched = update(content, at, name, code);
    if (patched === undefined) return indicators(source, 'FAIL', 'Agent indicator markers are incomplete or ambiguous');
    content = patched;
  }
  return content === source ? indicators(source, 'SKIP', 'already integrated') : indicators(content, 'OK');
}
