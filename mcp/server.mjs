import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import pkg from "./package.json" with { type: "json" };
import { request } from "./client.mjs";

const server = new McpServer({ name: "fzu-coursedesk", version: pkg.version });
const accountId = z
  .string()
  .min(1)
  .max(64)
  .describe("list_accounts 返回的本机账号 ID，不是学号");
const sheetId = z.string().uuid().describe("该账号的课表 ID");
const classId = z
  .number()
  .int()
  .min(0)
  .describe("list_courses 返回的教学班编号，仅在指定课表内有效");
const revision = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .describe("get_selection 或 list_courses 返回的草稿版本");
const target = { accountId, sheetId };
const source = { accountId: accountId.optional(), sheetId: sheetId.optional() };
const draft = { ...target, revision };
const week = z.number().int().min(1).max(64).describe("教学周，从 1 开始");
const name = z.string().trim().min(1).max(22);
const studentNumber = z
  .string()
  .regex(/^\d{6,16}$/)
  .describe("可选的学号预填值，首次同步成功才绑定");
const query = z.string().trim().max(100).optional();
const page = {
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(50).optional(),
};
const changes = z
  .array(
    z.strictObject({
      classId,
      selected: z
        .boolean()
        .optional()
        .describe("true 选择或改班，false 取消该班，省略则只编辑已选班"),
      score: z
        .number()
        .int()
        .min(1)
        .max(99999)
        .nullable()
        .optional()
        .describe("正整数，null 清空投分"),
      material: z
        .string()
        .min(1)
        .max(100)
        .nullable()
        .optional()
        .describe("沿用该班返回的教材选项，null 清空"),
    }),
  )
  .min(1)
  .max(100)
  .describe("同门课只传一个目标班。批量操作一次生效。");

function tool(id, title, description, fields, flags = {}) {
  const readOnlyHint = !flags.write;
  server.registerTool(
    id,
    {
      title,
      description,
      inputSchema: z.strictObject(fields),
      annotations: {
        readOnlyHint,
        destructiveHint: !!flags.overwrite,
        idempotentHint: readOnlyHint,
        openWorldHint: !!flags.school,
      },
    },
    async (args) => {
      try {
        const result = await request(id, args);
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
        };
      } catch (e) {
        return {
          isError: true,
          content: [{ type: "text", text: e.message || "课表应用不可用。" }],
        };
      }
    },
  );
}

tool(
  "list_accounts",
  "查看账号",
  "查看本机账号、当前课表和教务连接状态。只显示学号尾号。",
  {},
);
tool(
  "add_account",
  "添加本机账号",
  "新建独立账号，不切换当前账号。不得提供密码。",
  { name, studentNumber: studentNumber.optional() },
  { write: true },
);
tool(
  "edit_account",
  "编辑账号",
  "修改昵称或尚未绑定的预填学号。studentNumber 传空字符串可清除预填。",
  {
    accountId,
    name: name.optional(),
    studentNumber: z.union([studentNumber, z.literal("")]).optional(),
  },
  { write: true, overwrite: true },
);
tool(
  "switch_account",
  "切换当前账号",
  "在桌面应用里切换账号，保留其他账号的连接和草稿。",
  { accountId },
  { write: true },
);
tool(
  "disconnect_account",
  "断开教务连接",
  "仅断开指定账号的临时教务连接，保留课表和预选。",
  { accountId },
  { write: true, overwrite: true },
);
tool(
  "sync_courses",
  "同步最新选课",
  "为当前账号打开应用内学校登录页，密码只在应用内填写。同步异步进行，用 list_accounts 和 list_sheets 查看进度。",
  {
    accountId,
    includeDetails: z
      .boolean()
      .optional()
      .describe("同时读取教材、教学大纲和授课计划"),
  },
  { write: true, school: true },
);
tool(
  "list_sheets",
  "列出课表",
  "列出该账号的各次同步、试排和历史课表，默认当前账号。",
  { accountId: accountId.optional() },
);
tool(
  "switch_sheet",
  "切换课表",
  "切换当前账号的课表。若已有教务连接，先明确断开该账号。",
  target,
  { write: true },
);
tool(
  "get_timetable",
  "查看周课表",
  "按周和星期查看已选课、地点、教师、节次与冲突。缺省用该份课表保存的周次。",
  {
    ...source,
    week: week.optional(),
    day: z.number().int().min(1).max(7).optional(),
  },
);
tool(
  "compare_timetables",
  "双人课表",
  "按教学周比较两个不同账号的同课、各自有课、时段重叠与冲突。不会切换账号。",
  {
    left: z.strictObject({ accountId, sheetId: sheetId.optional() }),
    right: z.strictObject({ accountId, sheetId: sheetId.optional() }),
    week,
  },
);
tool(
  "list_courses",
  "按课程查教学班",
  "按课程名称、代码、老师或教室查课。返回可选班、本人已选班、时间、换班冲突和教材选项。",
  {
    ...source,
    query,
    teacher: query,
    selectedOnly: z.boolean().optional(),
    ...page,
  },
);
tool(
  "list_teachers",
  "查授课老师",
  "查看授课老师、课程名称和对应教学班编号，可按课名或教师姓名筛选。",
  { ...source, query, course: query, teacher: query, ...page },
);
tool(
  "get_class_details",
  "查看教学班资料",
  "读取指定班次的安排、教材、教学大纲、授课计划。仅返回已同步的本地资料。",
  { ...target, classId },
);
tool(
  "get_selection",
  "查看预选和投分",
  "查看本机选班、教材、积分使用与余额、冲突、待处理项和提交时会取消的记录。",
  source,
);
tool(
  "preview_changes",
  "试算预选调整",
  "一次试算选班、换班、取消、填分或修改教材，检查额度和冲突。不写数据。",
  { ...draft, changes },
);
tool(
  "save_selection",
  "保存本地选课草稿",
  "按草稿版本整体校验并保存指定修改，不提交到学校。未选中的班需显式 selected=true 才能填写分数。",
  { ...draft, changes },
  { write: true, overwrite: true },
);
tool(
  "prepare_submission",
  "核对待提交方案",
  "核对当前账号已连接的教务页面，返回冻结的提交清单和短时有效的 reviewId。不会提交。",
  draft,
  { write: true, school: true },
);
tool(
  "submit_selection",
  "发起正式提交确认",
  "只在用户明确要求正式提交时使用。打开福大课表的最终确认，用户点击确认后由应用提交一次并核对。返回等待确认不代表已提交。",
  { ...draft, reviewId: z.string().uuid() },
  { write: true, overwrite: true, school: true },
);
tool(
  "get_results",
  "查看已选结果和提交核对",
  "查看学校上次同步的勾选、中选记录和最近提交核对差异。未核对成功时不要自动再提交。",
  source,
);
await server.connect(new StdioServerTransport());
