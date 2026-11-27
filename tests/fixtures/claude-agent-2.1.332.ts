// CLAUDE_AGENT_2_1_332 keeps the minified bindings because the routing patch anchors on that exact Claude Code source.
export const CLAUDE_AGENT_2_1_332 = [
  'async function pn({agentInput:n,toolUseContext:e,modsCall:r,isParentRestored:g=!1,parentSignal:y,canUseTool:k,assistantMessage:T,onProgress:b,timing:W,enclosingToolUseId:me}){',
  'let{subagent_type:F,run_in_background:se,name:C,isolation:ye}=n,{prompt:pt,description:Be,cwd:Ye,effort:Xe}=n,mt=n.model,Dt=kTt()&&(Xe==="lower"||Xe==="higher")?Xe:void 0,tt=Xe==="lower"||Xe==="higher"?void 0:Xe,$r=Date.now();',
  'let _={agentType:F},G=!1,Ee=!1,ct=mt,H=Be,ne=!!se,Ce=1,Gt="Fixture",wt=void 0,J=pt,Oe=[];',
  'let je=G?"inherit":ct,Cn=Ee||e.spawnedByWorkflowRunId!==void 0?void 0:mss(_,{parentModel:e.loopModel,callModel:je,effortState:e.getAppState(),inheritedLayers:e.permissionLayers,isResume:!1});',
  '_=Cn?.definition??_;let ht=await $U({agentDefinition:_,model:je,toolUseContext:e,run:"spawn",detached:ne,onModelRestricted:(h,A)=>b?.({type:"notification",notification:{key:`agent-model-restricted-${_.agentType}-${Rh(h)}`,text:`${_.agentType} agent: ${QI(h,A)}`,priority:"medium",color:"warning",timeoutMs:1e4}})}),de=ht.model;',
  'if(!G&&tt!==void 0)_={..._,effort:tt};',
  'let Je=Ee?void 0:Yor({agentDefinition:_,isFork:G,modelFacts:ht,effortState:e.getAppState(),pickedEffortModel:$Q(e),inheritedLayers:e.permissionLayers,recordedBudgetText:void 0}),yt=Dt!==void 0&&!G&&Je?.subagentEffort!==void 0?k5t(de,Je.subagentEffort,Dt==="higher"?1:-1,{mayReachMax:s.CLAUDE_CODE_LINKED_SPINDLE!==!1}):void 0,Re=Je!==void 0&&yt!==void 0?{...Je,agentDefinition:{...Je.agentDefinition,effort:yt},subagentEffort:yt}:Je,Ht=G?void 0:yt??tt;',
  '_=Re?.agentDefinition??_;',
  'let st=cbe(_),Dn=()=>(hss(Cn),l("tengu_agent_tool_selected",{agent_type:st,model:tn(de),source:f(_.source),color:fe(_.color),is_built_in_agent:gc(_),is_resume:!1,is_async:ne,is_fork:G,is_name_given:Boolean(C&&C!==fw),effort_param:fe(Dt??tt),session_effort:fe(Re?.sessionEffort),subagent_effort:fe(Re?.subagentEffort),subagent_total_tokens_budget:Re?.totalTokensBudget,is_budget_on_top_of_start:Re?.totalTokensBudget===void 0?void 0:Re.isBudgetOnTopOfStart,agent_depth:Ce,agent_system_prompt_chars:Gt.length,...wt&&que(wt.name,wt.marketplace)}),tWt.of(e.session).recordSpawn({agentType:_.agentType,runInBackground:se,runsInBackground:ne,depth:Ce}));',
  'let re={prompt:J,resolvedAgentModel:de};',
  'let kt={agentDefinition:_,promptMessages:Oe,turnPrompt:J,toolUseContext:e,canUseTool:k,name:C,isAsync:ne,handbackOptIn:!G,querySource:e.options.querySource,model:je,modelFacts:ht,effort:Ht,cwd:Ye,description:H,preserveToolUseResults:!ge(),toolUseId:e.toolUseId};',
  'let Ze=Dn();re.spawnedSubagent=Ze;',
  'return { row:{description:H,model:de},runner:kt };',
  '}',
].join('');

// CLAUDE_AGENT_RESUME_2_1_332 stays a separate function because Claude Code resumes agents through Ms instead of pn.
export const CLAUDE_AGENT_RESUME_2_1_332 = [
  'async function Ms({agentId:e,prompt:n,promptOrigin:r,promptToolsUsed:h,promptToolsFromLoop:k,promptNoticeLengths:E,promptNoticeOwn:W,promptNoticeRunIds:N,promptRowSource:I,promptIsMeta:B,continueInterruptedTurn:T,waitingToolUse:z,finishesCutRun:Re,resultsOnly:Pe,toolUseContext:g,liveTranscript:Q,canUseTool:O,invokingRequestId:st,parentPromptId:Ge,userInitiated:be,suppressOwnerNotification:it,workerPermissionMode:ze,onDeliveryCommitted:re,isWebFetchLaunch:Te},q,Ft){',
  'let We=await ho({agentId:e,toolUseContext:g},{isResume:!0});',
  'let{admitted:{backgroundAdmission:$t,runInline:ve,awaitedByMainTurn:Rt,uiDescription:De},sidecarToolUseId:Tt,selectedAgent:K,requestedModel:fn,modelFacts:cn,resumedPickedEffortModel:vt,modelMove:pn,costControls:Ht,replayedBudget:gn,spawnEffort:je,observerMode:jn,workerTools:It,resumedWorktreePath:xt,resumedCwdOverride:wo,resumedSession:Mt}=We,ke=cn.model,{closed:ie}=Dhe.of(g.session);',
  'let C=g.taskRegistry;',
  'let On={outputFileReadable:i6(dx(g)),agentId:e,ownerAgentId:rt(),launchToolUseId:Tt,description:De,prompt:n,...r?.kind==="task-notification"&&{promptIsNotice:!0},model:ke,selectedAgent:K,taskRegistry:C};',
  'return { row:{description:On.description,model:On.model},costControls:Ht };',
  '}',
].join('');
