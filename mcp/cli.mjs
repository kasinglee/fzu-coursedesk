import { connectTools } from "./tools-client.mjs";
import { readFileSync } from "node:fs";
const client = await connectTools();
try {
  const [name, input] = process.argv.slice(2);
  if (!name || name === "list") {
    const { tools } = await client.listTools();
    console.log(
      JSON.stringify(
        tools.map(({ name, title }) => ({ name, title })),
        null,
        2,
      ),
    );
  } else if (name === "describe") {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === input);
    if (!tool) throw Error("请在 describe 后填写 list 列出的工具名。");
    console.log(JSON.stringify(tool, null, 2));
  } else {
    const args = JSON.parse(
      input === "-" ? readFileSync(0, "utf8") : input || "{}",
    );
    const r = await client.callTool({ name, arguments: args });
    if (r.isError) {
      console.error(r.content[0]?.text);
      process.exitCode = 1;
    } else console.log(JSON.stringify(r.structuredContent, null, 2));
  }
} finally {
  await client.close();
}
