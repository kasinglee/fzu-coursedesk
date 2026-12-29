import { join } from "node:path";
import { writeFile } from "node:fs/promises";

// Entirely fictional timetable for offline UI tests, including two overlapping sections.
export async function demo(profile) {
  const courses = Array.from({ length: 23 }, (_, i) => {
    const group = i > 17 ? i - 1 : i;
    const slot = 2 * Math.floor(group / 7) + 1;
    return {
      course_name: [
        "工程基础",
        "数据结构",
        "信息技术",
        "离散数学",
        "计算机网络",
        "大学英语",
        "程序设计",
        "计算机组成",
        "算法设计",
        "编译原理",
        "操作系统",
        "数值计算",
        "信号与系统",
        "线性代数",
        "概率统计",
        "大学物理",
        "体育",
        "软件工程",
        "数据库原理",
        "人工智能",
        "人机交互",
        "信息检索",
      ][group],
      course_type: group < 3 || group % 2 ? "学科选修" : "学科必修",
      kcdm: "EX" + group,
      credit: "2",
      hours: "32",
      teacher: i === 18 ? "示例乙" : i === 17 ? "示例甲" : "教师" + (i + 1),
      time_info: `1-16 星期${(group % 7) + 1}:${slot}-${slot + 1}节 示例楼 ${101 + i}`,
      textbook: `978000000000${group % 4} 示例教材${group % 4} 示范出版社 编写组 第2版 2026年`,
      plan: "2026-2027学年 01学期 教学计划",
      syllabus: "示例教学大纲",
    };
  });
  const path = join(profile, "demo.json");
  await writeFile(path, JSON.stringify({ courses }));
  await writeFile(
    join(profile, "demo_selection.json"),
    JSON.stringify({
      selected_orders: courses.map((_, i) => i).filter((i) => i !== 18),
    }),
  );
  return [path];
}
