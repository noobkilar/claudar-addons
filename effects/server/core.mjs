// What Claudar hands the addon, under the names its modules use.
export const core = {};
export const use = (given) => Object.assign(core, given);

export const profile = () => core.profile();
export const ticketSource = () => core.ticketSource();
export const toolInputOf = (input) => core.toolInputOf(input);
export const createForges = (settings) => core.createForges(settings);
export const forgeCommandOf = (...args) => core.forgeCommandOf(...args);
export const isTestCommand = (command) => core.isTestCommand(command);
