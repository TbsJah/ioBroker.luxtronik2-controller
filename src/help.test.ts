import { expect } from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ADAPTER_COMMANDS, ADAPTER_HELP, getAdapterHelpResponse } from './help';

/** Fachliche Nebenwirkungs-Klassifizierung eines `sendTo`-Befehls. */
type CommandSideEffectKind = 'read_only' | 'external_notification' | 'filesystem_write' | 'object_metadata_write';

/** Erwarteter Vertrag eines einzelnen `sendTo`-Befehls für Regressionstests. */
interface ExpectedCommandContract {
	/** Eindeutiger Befehlsname im `sendTo`-Dispatcher */
	command: string;
	/** Erwartete Write-Klassifizierung in `ADAPTER_COMMANDS` */
	write: boolean;
	/** Fachliche Einordnung der tatsächlichen Nebenwirkungen */
	sideEffect: CommandSideEffectKind;
	/** Erwartete Schlüsselbegriffe für Parameter-/Payload-Beschreibung in `ADAPTER_HELP` */
	paramKeywords: ReadonlyArray<string>;
	/** Erwartete Schlüsselbegriffe für Rückgabevertrag in `ADAPTER_HELP` */
	returnKeywords: ReadonlyArray<string>;
}

/** Extrahierter `onMessage`-Block mit erkanntem Befehlsnamen und zugehörigem Quellcode-Ausschnitt. */
interface ExtractedHandlerBlock {
	/** Erkannter Befehlsname aus `case` oder `command ===` */
	command: string;
	/** Quelltext-Ausschnitt dieses Befehlszweigs innerhalb von `onMessage()` */
	snippet: string;
}

/** Verbindliche Befehlsverträge inklusive Write-/Read-only-Klassifizierung und Doku-Anforderungen. */
const EXPECTED_COMMAND_CONTRACTS: ReadonlyArray<ExpectedCommandContract> = [
	{
		command: 'help',
		write: false,
		sideEffect: 'read_only',
		paramKeywords: ['none', 'no', 'keine', 'optional'],
		returnKeywords: ['help', 'commands'],
	},
	{
		command: 'getStateUsages',
		write: false,
		sideEffect: 'read_only',
		paramKeywords: ['ids', 'lang', 'optional', 'stateusages', 'request'],
		returnKeywords: ['version', 'usages', 'stateusages', 'error'],
	},
	{
		command: 'getHeatCurve',
		write: false,
		sideEffect: 'read_only',
		paramKeywords: ['message', 'param', 'curve', 'offset', 'config', 'optional'],
		returnKeywords: ['svg', 'data', 'base64', 'curve'],
	},
	{
		command: 'validateConfig',
		write: false,
		sideEffect: 'read_only',
		paramKeywords: ['config', 'native', 'optional', 'message'],
		returnKeywords: ['ok', 'errors', 'warnings', 'findings', 'summary'],
	},
	{
		command: 'getPvPreview',
		write: false,
		sideEffect: 'read_only',
		paramKeywords: ['config', 'pv', 'param', 'optional', 'message'],
		returnKeywords: ['svg', 'surplus', 'base64', 'warnings'],
	},
	{
		command: 'testTelegram',
		write: true,
		sideEffect: 'external_notification',
		paramKeywords: ['telegram', 'config', 'optional', 'none', 'message'],
		returnKeywords: ['ok', 'result', 'error', 'sent', 'status'],
	},
	{
		command: 'runDtaBackup',
		write: true,
		sideEffect: 'filesystem_write',
		paramKeywords: ['none', 'no', 'optional', 'dta', 'backup'],
		returnKeywords: ['ok', 'filePath', 'sizeKb', 'error', 'status'],
	},
	{
		command: 'getHistoryInstancesWithBuckets',
		write: false,
		sideEffect: 'read_only',
		paramKeywords: ['none', 'no', 'optional'],
		returnKeywords: ['array', 'label', 'value', 'bucket', 'instances'],
	},
	{
		command: 'configureWidgetHistory',
		write: true,
		sideEffect: 'object_metadata_write',
		paramKeywords: ['widgetGroup', 'targetInstance', 'mode', 'payload'],
		returnKeywords: ['result', 'details', 'error', 'ok'],
	},
];

/** Erwartete Qualitäts-, Diagnose- und Recovery-States, die im Hilfetext dokumentiert sein sollen. */
const EXPECTED_DIAGNOSTIC_STATE_TOKENS: ReadonlyArray<string> = [
	'live_quality_json',
	'cost_summary_json',
	'decision_log_json',
	'circuits_summary_json',
	'dta_backup_status_json',
	'config_validation_json',
];

/** Muster für schreibende/externe Nebenwirkungen, die in Read-only-Handlern von `onMessage()` verboten sind. */
const FORBIDDEN_READONLY_SIDE_EFFECTS: ReadonlyArray<RegExp> = [
	/\bexecuteDtaBackup\s*\(/,
	/\bconfigureWidgetHistory\s*\(/,
	/\bwriteFileAsync\s*\(/,
	/\bdelFileAsync\s*\(/,
	/\bsyncConfigValue\s*\(/,
	/\bsendTelegram\w*\s*\(/,
	/\btestTelegram\w*\s*\(/,
	/\bwriteParameter\w*\s*\(/,
	/\bwriteModbus\w*\s*\(/,
	/\bsetForeignState\w*\s*\(/,
];

/**
 * Lädt den Quelltext von `src/main.ts` (kompatibel mit direkter Ausführung unter `src/` und kompiliertem `build/`).
 *
 * @returns Vollständiger Quelltext von `src/main.ts`.
 */
function readMainSource(): string {
	const candidates = [path.resolve(__dirname, 'main.ts'), path.resolve(__dirname, '..', 'src', 'main.ts')];
	for (const filePath of candidates) {
		if (fs.existsSync(filePath)) {
			return fs.readFileSync(filePath, 'utf8');
		}
	}
	throw new Error(`Could not locate src/main.ts in: ${candidates.join(', ')}`);
}

/**
 * Extrahiert den vollständigen Methodenrumpf von `onMessage(...)` aus `src/main.ts` per Klammerzählung.
 *
 * @param source - Quelltext von `src/main.ts`.
 * @returns Methodenrumpf von `onMessage()` inkl. umschließender geschweifter Klammern.
 */
function extractOnMessageBody(source: string): string {
	const startIdx = source.indexOf('private async onMessage(');
	if (startIdx === -1) {
		throw new Error('Could not find onMessage() handler in src/main.ts');
	}
	const openBraceIndex = source.indexOf('{', startIdx);
	if (openBraceIndex === -1) {
		throw new Error('Could not find opening brace of onMessage() in src/main.ts');
	}

	let depth = 0;
	for (let i = openBraceIndex; i < source.length; i++) {
		const ch = source[i];
		if (ch === '{') {
			depth++;
		} else if (ch === '}') {
			depth--;
			if (depth === 0) {
				return source.slice(openBraceIndex, i + 1);
			}
		}
	}

	throw new Error('Unbalanced braces while parsing onMessage() in src/main.ts');
}

/**
 * Ermittelt alle in `onMessage()` abgefragten `sendTo`-Befehle sowie ihre jeweiligen Handler-Ausschnitte.
 * Erkennt sowohl `switch (obj.command)`-`case`-Zweige als auch `if (obj.command === '...')`-Prüfungen.
 *
 * @param onMessageBody - Extrahierter Methodenrumpf von `onMessage()`.
 * @returns Liste erkannter Befehlszweige in Quellcode-Reihenfolge.
 */
function extractOnMessageHandlers(onMessageBody: string): ExtractedHandlerBlock[] {
	const markerRegex =
		/\bcase\s+['"]([a-zA-Z0-9_-]+)['"]\s*:|(?:obj\.command|command|cmd)\s*===\s*['"]([a-zA-Z0-9_-]+)['"]/g;
	const markers: Array<{ command: string; index: number }> = [];

	let match: RegExpExecArray | null = markerRegex.exec(onMessageBody);
	while (match !== null) {
		const command = match[1] ?? match[2];
		if (command) {
			markers.push({ command, index: match.index });
		}
		match = markerRegex.exec(onMessageBody);
	}

	const blocks: ExtractedHandlerBlock[] = [];
	for (let i = 0; i < markers.length; i++) {
		const current = markers[i];
		const endIndex = i + 1 < markers.length ? markers[i + 1].index : onMessageBody.length;
		blocks.push({
			command: current.command,
			snippet: onMessageBody.slice(current.index, endIndex),
		});
	}
	return blocks;
}

/**
 * Extrahiert den Dokumentationsabschnitt eines einzelnen Befehls aus `ADAPTER_HELP`.
 *
 * @param helpText - Vollständiger Hilfetext (`ADAPTER_HELP`).
 * @param command - Gesuchter Befehlsname.
 * @returns Dokumentationszeile(n) des Befehls oder leerer String, falls nicht gefunden.
 */
function extractCommandHelpSection(helpText: string, command: string): string {
	const lines = helpText.split(/\r?\n/);
	const startIdx = lines.findIndex(line => line.trimStart().startsWith(`- ${command} (`));
	if (startIdx === -1) {
		return '';
	}

	const collected = [lines[startIdx]];
	for (let i = startIdx + 1; i < lines.length; i++) {
		const trimmed = lines[i].trimStart();
		if (trimmed.startsWith('- ') || trimmed.startsWith('#') || trimmed === '') {
			break;
		}
		collected.push(lines[i]);
	}
	return collected.join('\n');
}

describe('MCP sendTo help response', () => {
	it('returns the standard { help, commands } structure', () => {
		const res = getAdapterHelpResponse();

		expect(res).to.be.an('object');
		expect(res.help).to.be.a('string').and.not.be.empty;
		expect(res.commands).to.be.an('array').with.lengthOf(ADAPTER_COMMANDS.length);
	});

	it('declares all adapter commands uniquely with matching write/read-only contracts', () => {
		const res = getAdapterHelpResponse();
		const names = res.commands.map(c => c.command);

		expect(new Set(names).size).to.equal(names.length);

		for (const contract of EXPECTED_COMMAND_CONTRACTS) {
			const declared = res.commands.find(c => c.command === contract.command);
			expect(declared, `Command '${contract.command}' should be declared in ADAPTER_COMMANDS`).to.deep.equal({
				command: contract.command,
				write: contract.write,
			});
		}

		const helpCmd = res.commands.find(c => c.command === 'help');
		expect(helpCmd).to.deep.equal({ command: 'help', write: false });
	});

	it('matches ADAPTER_COMMANDS bidirectionally against onMessage() handlers in src/main.ts', () => {
		const mainSource = readMainSource();
		const onMessageBody = extractOnMessageBody(mainSource);
		const handlerBlocks = extractOnMessageHandlers(onMessageBody);
		const handledCommands = Array.from(new Set(handlerBlocks.map(b => b.command)));
		const declaredCommands = ADAPTER_COMMANDS.map(c => c.command);

		expect(handledCommands, 'onMessage() should handle at least one sendTo command').to.not.be.empty;

		for (const declared of declaredCommands) {
			expect(
				handledCommands,
				`Declared command '${declared}' must have a matching handler in src/main.ts onMessage()`,
			).to.include(declared);
		}

		for (const handled of handledCommands) {
			expect(
				declaredCommands,
				`Handled command '${handled}' in src/main.ts onMessage() must be declared in ADAPTER_COMMANDS`,
			).to.include(handled);
		}
	});

	it('verifies read-only vs. write classification against actual side effects in onMessage()', () => {
		const mainSource = readMainSource();
		const onMessageBody = extractOnMessageBody(mainSource);
		const handlerBlocks = extractOnMessageHandlers(onMessageBody);
		const snippetByCommand = new Map<string, string>();

		for (const block of handlerBlocks) {
			const existing = snippetByCommand.get(block.command) ?? '';
			snippetByCommand.set(block.command, `${existing}\n${block.snippet}`);
		}

		for (const entry of ADAPTER_COMMANDS) {
			const contract = EXPECTED_COMMAND_CONTRACTS.find(c => c.command === entry.command);
			expect(
				contract,
				`Add an explicit side-effect contract for '${entry.command}' in EXPECTED_COMMAND_CONTRACTS`,
			).to.not.equal(undefined);

			if (!contract) {
				continue;
			}

			const expectedWrite = contract.sideEffect !== 'read_only';
			expect(
				entry.write,
				`Command '${entry.command}' (sideEffect=${contract.sideEffect}) has mismatched write flag`,
			).to.equal(expectedWrite);

			const snippet = snippetByCommand.get(entry.command) ?? '';
			expect(snippet, `Handler snippet for '${entry.command}' should exist in src/main.ts`).to.not.be.empty;

			if (!entry.write) {
				for (const forbidden of FORBIDDEN_READONLY_SIDE_EFFECTS) {
					expect(
						forbidden.test(snippet),
						`Read-only command '${entry.command}' must not invoke side effect matching ${String(forbidden)}`,
					).to.equal(false);
				}
			}
		}
	});

	it('documents every declared command with parameter and return contract inside ADAPTER_HELP', () => {
		for (const { command, write } of ADAPTER_COMMANDS) {
			const section = extractCommandHelpSection(ADAPTER_HELP, command);
			expect(section, `ADAPTER_HELP must document '- ${command} (...)'`).to.not.be.empty;

			const lower = section.toLowerCase();
			if (write) {
				expect(lower, `Write command '${command}' should be marked as write/side-effecting`).to.satisfy(
					(text: string) => text.includes('write') || text.includes('side effect'),
				);
			} else {
				expect(lower, `Read-only command '${command}' should be marked as read-only`).to.include('read-only');
			}

			const contract = EXPECTED_COMMAND_CONTRACTS.find(c => c.command === command);
			if (contract) {
				expect(
					contract.paramKeywords.some(kw => lower.includes(kw.toLowerCase())),
					`ADAPTER_HELP for '${command}' should describe its parameter contract (${contract.paramKeywords.join(', ')})`,
				).to.equal(true);
				expect(
					contract.returnKeywords.some(kw => lower.includes(kw.toLowerCase())),
					`ADAPTER_HELP for '${command}' should describe its return contract (${contract.returnKeywords.join(', ')})`,
				).to.equal(true);
			}
		}
	});

	it('documents key quality, diagnostic, and recovery states in ADAPTER_HELP', () => {
		for (const stateToken of EXPECTED_DIAGNOSTIC_STATE_TOKENS) {
			expect(ADAPTER_HELP, `ADAPTER_HELP should document diagnostic/quality state '${stateToken}'`).to.include(
				stateToken,
			);
		}
	});

	it('returns a fresh copy of commands so callers cannot mutate ADAPTER_COMMANDS', () => {
		const res = getAdapterHelpResponse();
		const originalWrite = ADAPTER_COMMANDS[0].write;
		res.commands[0].write = !originalWrite;

		expect(ADAPTER_COMMANDS[0].write).to.equal(originalWrite);
	});
});
