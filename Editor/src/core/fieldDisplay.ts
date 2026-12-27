import { isPlainObject } from "lodash";

import { JsonHelper } from "../utils/data/jsonHelper";

/** 脚本没写对时，引用的名字可能不是文字，例如 { "name": 123 }。 */
export const nameText = (name: unknown) => (typeof name === "string" ? name : String(name ?? ""));

/** 在下划线、斜杠、横杠、& 之后和驼峰单词之间切开；12-1 这样的编号、.png 这样的后缀不拆。 */
const wordsOf = (text: string): string[] =>
  text.split(/(?<=[_/&])|(?<=[A-Za-z]\.)(?=\w{5,})|(?<=-)(?=[A-Za-z])|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/).filter(Boolean);

/** 换行时可以断开的几段，不会从单词中间断开；末尾的一两个字母、数字跟着前一个词，不单独落在一行。 */
export const splitWords = (text: string): string[] => {
  const words = wordsOf(text);
  return words.length > 1 && /^\w{1,2}$/.test(words.at(-1)!) ? [...words.slice(0, -2), words.slice(-2).join("")] : words;
};

/** 看不见、不占宽度的换行点。不用 <wbr>：大图里会多出几千个元素，图片就导不出来了。 */
const BREAK = "\u200b";

/** 连着写的一段在哪里可以断开：fits 个字符以内的不拆，列表和路径先在逗号、斜杠后面断开，名称只在单词之间断开。 */
function breakRun(run: string, fits: number): string {
  if (run.length <= fits) return run;
  const parts = run.split(/(?<=[,/])/);
  return (parts.length > 1 ? parts.map((part) => breakRun(part, fits)) : splitWords(run)).join(BREAK);
}

/** 给卡片上的文字标出可以换行的位置；fits 个字符以内的坐标、路径、名称和「键: 值」不拆，放不下就整个换到下一行。 */
export const breakable = (text: string, fits = 0): string =>
  text
    .replace(/[\w.]+: [^\s；、（）]+/g, (pair) => (pair.length <= fits ? pair.replace(" ", "\u00a0") : pair))
    .replace(/[\w./&,[\]-]+/g, (run) => breakRun(run, fits));

/** 小字大约写多宽，以字号为 1。 */
export const widthOf = (text: string) =>
  [...text].reduce((sum, char) => sum + (char > "\u2e7f" ? 1 : /[MWmw]/.test(char) ? 0.87 : /[A-Z]/.test(char) ? 0.69 : /[Iijlftr1.-]/.test(char) ? 0.35 : 0.6), 0);

/** 去向标签最窄时看得见的开头、留得下的结尾有多宽。 */
const TAG = { start: 6.6, end: 5.6 };

/** 从名字里拆出结尾，尽量是整个单词。 */
function splitEnd(name: string): [start: string, end: string] {
  const words = wordsOf(name);
  const pieces = widthOf(words.at(-1)!) > TAG.end ? [...name] : words;
  let end = "";
  while (widthOf(pieces.at(-1) + end) <= TAG.end) end = pieces.pop() + end;
  return [pieces.join(""), end];
}

/** 去向标签放不下全名时由样式截掉后面。同一组里开头一样的这样截完分不清，所以把结尾拆出来，只截前面那段；其余的结尾是空的。 */
export const splitAlike = (names: string[]): [start: string, end: string][] =>
  names.map((name) => {
    let room = TAG.start;
    const start = [...name].filter((char) => (room -= widthOf(char)) >= 0).join("");
    return start !== name && names.some((other) => other !== name && other.startsWith(start)) ? splitEnd(name) : [name, ""];
  });

const isPlain = (value: unknown) => value === null || typeof value !== "object";
const isListOf = (value: unknown, type: string) => Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === type);
const isNumbers = (value: unknown): value is number[] => isListOf(value, "number");
const isWords = (value: unknown): value is string[] => isListOf(value, "string");
const isPair = (value: unknown): value is [string, string] => isWords(value) && value.length === 2;

/** 卡片上怎么写一个字段的值：文字列表用顿号隔开，嵌套的对象整理成「键: 值」，其余照 JSON 原样；完整内容悬停看。 */
export function fieldText(name: string, value: unknown): string {
  if (name === "replace") {
    const pairs = isPair(value) ? [value] : value;
    if (Array.isArray(pairs) && pairs.length && pairs.every(isPair)) return pairs.map(([from, to]) => `${from}→${to || '""'}`).join("、");
  }
  if (isWords(value)) return value.map((text) => text || '""').join("、");
  if (isPlain(value) || (Array.isArray(value) && value.every(isPlain))) return JsonHelper.objToString(value) ?? String(value);
  if ((name === "all_of" || name === "any_of") && Array.isArray(value)) return value.map(summarizeRecognition).join("、");
  // focus 的一条通知只写内容，发到哪里悬停看
  const { content } = value as { content?: unknown };
  if (name === "focus" && typeof content === "string" && content) return content;
  return formatValue(value);
}

function formatValue(value: unknown): string {
  if (typeof value === "string") return quoteIfAmbiguous(value);
  if (isPlain(value)) return String(value);
  if (isNumbers(value)) return `[${value}]`;
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    return value.map((item) => {
      const text = formatValue(item);
      if (isPlain(item) || isNumbers(item)) return text;
      return Array.isArray(item) ? `[${text}]` : `（${text}）`;
    }).join("、");
  }
  const entries = Object.entries(value as object);
  if (!entries.length) return "{}";
  return entries.map(([key, item]) => {
    const text = formatValue(item);
    const isNested = !isPlain(item) && !Array.isArray(item);
    return `${key}${isNested ? `（${text}）` : `: ${text}`}`;
  }).join("；");
}

/** 文字写得像数字、true、null，或者是空的，加上引号才分得清。 */
const quoteIfAmbiguous = (text: string) => (/^(-?\d+(\.\d+)?|true|false|null)?$/.test(text) ? `"${text}"` : text);

/** 识别组合（all_of / any_of）里的一项：别的节点，或者用名称、识别类型代表的内联识别。 */
function summarizeRecognition(item: unknown): string {
  if (isPlain(item) || Array.isArray(item)) return formatValue(item);
  const inline = item as Record<string, unknown>;
  if (typeof inline.sub_name === "string" && inline.sub_name) return inline.sub_name;
  const recognition = inline.recognition as string | { type?: unknown; param?: Record<string, unknown> } | null | undefined;
  const isNested = !!recognition && typeof recognition === "object";
  const type = isNested ? recognition.type : recognition;
  if (typeof type !== "string" || !type) return `（${formatValue(item)}）`;
  const param = (isNested && recognition.param) || inline;
  const detail = param.expected ?? param.template ?? param.custom_recognition;
  return detail === undefined ? type : `${type}（${formatValue(detail)}）`;
}

/** 小标题已经写明是自定义识别或动作，字段名里不再重复。 */
export const fieldLabel = (key: string) =>
  key.replace(/^custom_(recognition|action)_param$/, "param").replace(/^custom_(?=recognition|action)/, "");

/** 节点的 anchor 会把这个锚点设到哪：只写名字时是节点自己，写成对象时是对应的值，清除时是空字符串。 */
export const anchorTarget = (anchor: unknown, name: string, owner: string): string =>
  isPlainObject(anchor) ? nameText((anchor as Record<string, unknown>)[name]) : owner;
