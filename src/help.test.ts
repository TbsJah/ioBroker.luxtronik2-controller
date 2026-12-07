import { expect } from 'chai';
import { ADAPTER_COMMANDS, ADAPTER_HELP, getAdapterHelpResponse } from './help';

describe('MCP sendTo help response', () => {
	it('returns the standard { help, commands } structure', () => {
		const res = getAdapterHelpResponse();

		expect(res).to.be.an('object');
		expect(res.help).to.be.a('string').and.not.be.empty;
		expect(res.commands).to.be.an('array').with.lengthOf(ADAPTER_COMMANDS.length);
	});

	it('declares help itself as read-only and lists all adapter commands uniquely', () => {
		const res = getAdapterHelpResponse();
		const names = res.commands.map(c => c.command);

		expect(new Set(names).size).to.equal(names.length);

		const helpCmd = res.commands.find(c => c.command === 'help');
		expect(helpCmd).to.deep.equal({ command: 'help', write: false });

		const telegramCmd = res.commands.find(c => c.command === 'testTelegram');
		expect(telegramCmd).to.deep.equal({ command: 'testTelegram', write: true });

		for (const readOnlyName of ['getHeatCurve', 'validateConfig', 'getPvPreview']) {
			const cmd = res.commands.find(c => c.command === readOnlyName);
			expect(cmd, `Command '${readOnlyName}' should be declared`).to.deep.equal({
				command: readOnlyName,
				write: false,
			});
		}
	});

	it('documents every declared command inside ADAPTER_HELP', () => {
		for (const { command } of ADAPTER_COMMANDS) {
			expect(ADAPTER_HELP).to.include(`- ${command} (`);
		}
	});

	it('returns a fresh copy of commands so callers cannot mutate ADAPTER_COMMANDS', () => {
		const res = getAdapterHelpResponse();
		res.commands[0].write = true;

		expect(ADAPTER_COMMANDS[0].write).to.equal(false);
	});
});
