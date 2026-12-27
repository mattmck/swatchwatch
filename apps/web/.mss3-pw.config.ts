import base from "/Users/matt/swatchwatch/.claude/worktrees/agent-a701bb2234f047234/apps/web/playwright.config";
const url = process.env.WEB_BASE ?? "http://localhost:3117";
export default { ...base, testDir: process.env.PWDIR ?? "/Users/matt/swatchwatch/.claude/worktrees/agent-a701bb2234f047234/apps/web/e2e", outputDir: "/private/tmp/claude-501/s/693640163111/scratchpad/mss1017/pw-out", webServer: undefined, use: { ...base.use, baseURL: url, trace: "off" } };
