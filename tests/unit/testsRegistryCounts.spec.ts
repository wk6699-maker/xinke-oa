import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { compareRegistryCounts, parseRegistryCounts } from "../../scripts/check-registry.mjs";

/**
 * 登记表头部的计数行是手工维护的摘要，加一个用例文件就会漂。
 * `npm run check:registry` 会把它与实测文件数比对，这里钉住比对规则本身：
 * 解析认哪些写法、认不出时怎么报、哪个方向的差异对应哪条提示。
 */

const byDir = (unit: number, e2e: number) => [
  { dir: "tests/unit", total: unit },
  { dir: "tests/e2e", total: e2e },
];

describe("登记表计数行", () => {
  it("从标准写法里取出两个数", () => {
    const text = "单元：217 个文件；E2E：43 个文件。\n";
    expect(parseRegistryCounts(text)).toEqual({ unit: 217, e2e: 43 });
  });

  it("取不到计数行时返回 null，而不是当成 0", () => {
    const text = "单元用例与 E2E 用例都写在下面的列表里。\n";
    expect(parseRegistryCounts(text)).toBeNull();
  });

  it("计数行被删掉时给出一条明确提示", () => {
    const diffs = compareRegistryCounts(null, byDir(217, 43));
    expect(diffs).toEqual(["docs/tests-registry.md 缺少「单元：N 个文件；E2E：M 个文件。」计数行"]);
  });

  it("两个数都对得上时不产生差异", () => {
    expect(compareRegistryCounts({ unit: 217, e2e: 43 }, byDir(217, 43))).toEqual([]);
  });

  it("单元数写少一个会被抓住，并写出两边各是多少", () => {
    const diffs = compareRegistryCounts({ unit: 216, e2e: 43 }, byDir(217, 43));
    expect(diffs).toEqual(["计数行写单元 216 个，实际 217 个"]);
  });

  it("E2E 数写错也单独报，不与单元那条混在一起", () => {
    const diffs = compareRegistryCounts({ unit: 217, e2e: 41 }, byDir(217, 43));
    expect(diffs).toEqual(["计数行写 E2E 41 个，实际 43 个"]);
  });

  it("两个都错时两条各报一条", () => {
    const diffs = compareRegistryCounts({ unit: 210, e2e: 40 }, byDir(217, 43));
    expect(diffs).toHaveLength(2);
  });

  it("仓库里那份登记表的计数行本身能被解析", () => {
    // 这条不比对数字——数字天天变，比对由 check:registry 在 gate 里做。
    // 它只保证「登记表还是那句话」，避免某次编辑把格式改掉后门禁静默失效。
    const text = readFileSync("docs/tests-registry.md", "utf8");
    expect(parseRegistryCounts(text)).not.toBeNull();
  });
});
