import pc from 'picocolors';
import * as p from '@clack/prompts';
import type { ConflictInfo, LocalProvider, LocalProviderModel } from './types.js';
import { formatAccountTag } from './account-display.js';

export function formatModelLabel(model: Pick<LocalProviderModel, 'id' | 'name'>): string {
  const trimmed = model.name.trim();
  if (trimmed && trimmed !== model.id) return trimmed;

  const id = model.id;
  const claude = id.match(/^claude-([\w-]+?)-(\d+)-(\d+)(?:-\d{8})?$/);
  if (claude) {
    const tier = claude[1]!.split('-').map(part =>
      part.charAt(0).toUpperCase() + part.slice(1),
    ).join(' ');
    return `Claude ${tier} ${claude[2]}.${claude[3]}`;
  }

  const gpt = id.match(/^gpt-(\d+(?:\.\d+)?)(?:-([\w-]+))?$/i);
  if (gpt) {
    const suffix = gpt[2] ? ` ${gpt[2].split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')}` : '';
    return `GPT-${gpt[1]}${suffix}`;
  }

  return id;
}

function formatContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(2).replace(/0+$/, '')}M`;
  }
  if (tokens >= 1_000) {
    const thousands = tokens / 1_000;
    return `${Number.isInteger(thousands) ? thousands : thousands.toFixed(1).replace(/\.0$/, '')}K`;
  }
  return String(tokens);
}

export function formatModelCapabilities(
  model: Pick<LocalProviderModel, 'contextWindow' | 'contextWindowUnconfirmed' | 'usageMultiplier' | 'usageMultiplierApplies' | 'peakCostMultiplier' | 'deprecated'>,
): string {
  const capabilities: string[] = [];
  if (model.contextWindow) capabilities.push(`${formatContextWindow(model.contextWindow)} context`);
  else if (model.contextWindowUnconfirmed) capabilities.push('context unconfirmed');
  if (model.usageMultiplier !== undefined) capabilities.push(`${model.usageMultiplier}x usage`);
  else if (model.usageMultiplierApplies) capabilities.push('usage multiplier unconfirmed');
  if (model.peakCostMultiplier !== undefined) capabilities.push(`${model.peakCostMultiplier}x at peak`);
  if (model.deprecated) capabilities.push('deprecated');
  return `[${capabilities.join(', ')}]`;
}

const bar = pc.gray('│');
const hline = pc.gray('─');

const ansiPattern = new RegExp(String.raw`\u001B\[[0-9;]*m`, 'gu');

function stripAnsi(s: string): string {
  return s.replace(ansiPattern, '');
}

function panelWidth(lines: string[], title: string): number {
  const maxLine = lines.reduce((max, line) => Math.max(max, stripAnsi(line).length), 0);
  return Math.max(maxLine, stripAnsi(title).length) + 2;
}

export function printPanel(title: string, lines: string[]): void {
  const width = panelWidth(lines, title);
  const topRule = hline.repeat(Math.max(width - stripAnsi(title).length - 1, 1));
  process.stdout.write(`${bar}\n`);
  process.stdout.write(`${pc.green('◇')}  ${pc.bold(title)} ${pc.gray(topRule + '╮')}\n`);
  for (const line of lines) {
    if (line.trim() === '') {
      process.stdout.write(`${bar}  ${bar}\n`);
      continue;
    }
    const pad = ' '.repeat(Math.max(width - stripAnsi(line).length, 0));
    process.stdout.write(`${bar}  ${line}${pad}${bar}\n`);
  }
  process.stdout.write(`${pc.gray('├' + '─'.repeat(width + 2) + '╯')}\n`);
}

export function leverframeIntro(section: string): void {
  p.intro(`${pc.bold(pc.cyan('Leverframe'))}${pc.bold(`: ${section}`)}`);
}

export function leverframeOutro(status: string, detail?: string): void {
  p.outro(detail
    ? `${pc.green(status)} ${pc.dim('—')} ${detail}`
    : pc.green(status));
}

export function fmtModel(label: string, id?: string): string {
  const tag = / \[([A-Z0-9]{3,4})\]$/.exec(label);
  const display = tag
    ? `${pc.cyan(pc.bold(label.slice(0, tag.index)))} ${formatAccountTag(tag[1]!)}` : pc.cyan(pc.bold(label));
  return id ? `${display} ${pc.dim(`(${id})`)}` : display;
}

export function fmtProvider(name: string): string {
  return pc.cyanBright(pc.bold(name));
}

export function fmtProviderBracket(providerId: string, providerName: string, isFree?: boolean): string {
  const color = providerTagColor(providerId);
  const text = isFree ? `${providerName} · free` : providerName;
  return color(pc.bold(`(${text})`));
}

function providerTagColor(providerId: string): (text: string) => string {
  switch (providerId) {
    case 'anthropic':
      return pc.yellow;
    case 'anthropic-api':
      return pc.magenta;
    case 'openai':
    case 'openai-chatgpt-plan':
      return pc.white;
    default:
      return pc.yellow;
  }
}

export function fmtCommand(cmd: string): string {
  return pc.cyan(cmd);
}

export function fmtPath(path: string): string {
  return pc.cyan(path);
}

export function fmtUrl(url: string): string {
  return pc.cyan(url);
}

export function fmtCount(n: number, noun: string): string {
  return `${pc.bold(String(n))} ${noun}${n === 1 ? '' : 's'}`;
}

export function fmtRecentHint(): string {
  return pc.yellow('recent');
}

export function fmtEnabledStar(enabled: boolean): string {
  return enabled ? pc.yellow('★') : pc.dim('○');
}

export function providerSelectOption(provider: Pick<LocalProvider, 'id' | 'name' | 'models'>) {
  return {
    value: provider.id,
    label: fmtProvider(provider.name),
    hint: `${provider.models.length} model${provider.models.length !== 1 ? 's' : ''}`,
  };
}

export function modelSelectOption(model: LocalProviderModel, hint?: string) {
  const label = formatModelLabel(model);
  const defaultHint = hint
    ?? (model.accountName ? `${model.accountName} · ${model.upstreamModelId}`
      : model.name !== model.id ? model.id : model.brand || model.family || '');
  return {
    value: model.id,
    label: `${fmtModel(model.accountTag ? label.replace(/ \[[A-Z0-9]{3,4}\]$/, '') : label)}${model.accountTag ? ` ${formatAccountTag(model.accountTag)}` : ''} ${pc.dim(formatModelCapabilities(model))}`,
    hint: hint === 'recent' ? fmtRecentHint() : defaultHint,
  };
}

export function navOption(value: string, label: string, hint = '') {
  return { value, label: pc.cyan(label), hint };
}

export function confirmLaunchMessage(
  target: string,
  modelLabel: string,
  modelId: string,
  providerName: string,
  via?: string,
): string {
  const viaSuffix = via ? ` ${pc.dim('(')}${via}${pc.dim(')')}` : '';
  return `Launch ${pc.bold(target)} · ${fmtModel(modelLabel, modelId)} ${pc.dim('via')} ${fmtProvider(providerName)}?${viaSuffix}`;
}

export function logConnected(name: string, modelCount: number): void {
  p.log.success(
    `${pc.bold('Connected')} ${pc.dim('·')} ${fmtCount(modelCount, 'model')} ${pc.dim('—')} ${fmtProvider(name)}`,
  );
}

export function logKeyStoredUnverified(name: string, modelCount: number): void {
  p.log.success(
    `${pc.bold('API key stored')} ${pc.dim('·')} ${fmtCount(modelCount, 'model')} ${pc.dim('—')} ${fmtProvider(name)}`,
  );
}

export function printWelcomePanel(): void {
  printPanel(pc.cyan('Welcome to Leverframe'), [
    `${pc.white("Let's get you set up.")}`,
    `${pc.dim('You can manage providers later with ')}${fmtCommand('leverframe providers')}${pc.dim('.')}`,
  ]);
}

export function printEnvConflictPanel(conflicts: ConflictInfo[]): void {
  if (conflicts.length === 0) return;
  printPanel(pc.yellow('Env overrides'), [
    `${pc.white('These variables will be ')}${pc.yellow(pc.bold('temporarily removed'))}${pc.white(' for the Claude Code child process:')}`,
    '',
    ...conflicts.map(c => `  ${pc.dim(c.name)}${pc.white('=')}${pc.yellow(c.value)}`),
  ]);
}

export function printProviderDetailPanel(
  name: string,
  modelCount: number,
  authLabel: string,
  discoveryError: string | undefined,
): void {
  printPanel(fmtProvider(name), [
    `${pc.bold('Models')}  ${pc.cyan(String(modelCount))} cached`,
    `${pc.bold('Auth')}    ${pc.white(authLabel)}`,
    ...(discoveryError === undefined ? [] : [`${pc.bold('Discovery error')}  ${pc.yellow(discoveryError)}`]),
  ]);
}

export function printOAuthStepsPanel(title: string, providerLabel: string, flow: 'device' | 'browser' | 'manual' = 'device'): void {
  printPanel(pc.cyan(title), [
    `${pc.white('1. Open the URL below in your browser')}`,
    ...(flow === 'device' ? [
      `${pc.white('2. Enter the code when prompted')}`,
      `${pc.white('3. Approve access for ')}${fmtProvider(providerLabel)}`,
    ] : [
      `${pc.white('2. Approve access for ')}${fmtProvider(providerLabel)}`,
      pc.white(flow === 'manual' ? '3. Paste the full localhost callback URL here' : '3. Return here after the browser confirms sign-in'),
    ]),
  ]);
}

export function printGatewayMaskPanel(): void {
  printPanel(pc.cyan('Claude Desktop / Cowork'), [
    `${pc.white('Gateway discovery filters competitor model names in ids.')}`,
    `${pc.white('Masking keeps discovery working while display names stay readable.')}`,
  ]);
}

export function printNetworkWarningPanel(): void {
  printPanel(pc.yellow('Network mode'), [
    `${pc.yellow(pc.bold('Anyone on your network'))}${pc.white(' who knows the password can use this server through your account.')}`,
  ]);
}

export function printFavoritesOnlyPanel(): void {
  printPanel(pc.cyan('Favorites-only mode'), [
    `${pc.white('Limits ')}${pc.cyan('GET /anthropic/v1/models')}${pc.white(' to your curated favorites.')}`,
    `${pc.white('Registry models not in your favorites will not appear in the Desktop / Cowork picker.')}`,
    `${pc.white('Edit with ')}${pc.cyan('leverframe models')}${pc.white('.')}`,
  ]);
}
