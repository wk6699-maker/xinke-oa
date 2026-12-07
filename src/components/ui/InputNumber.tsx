/**
 * 金额/数字输入：统一 inputMode、过滤非法字符，金额默认最多两位小数。
 * 受控值保持字符串，页面负责转换为数字或 minor unit。
 */
import type { ChangeEvent, InputHTMLAttributes } from "react";

const MONEY_PATTERN = /^[-]?[0-9]*(\.[0-9]{0,2})?$/;
const NUMBER_PATTERN = /^[-]?[0-9]*(\.[0-9]{0,6})?$/;

export function isMoneyInput(value: string): boolean {
  return value === "" || MONEY_PATTERN.test(value);
}

export function InputNumber({
  value,
  onChange,
  money = true,
  ...rest
}: {
  value: string;
  onChange: (value: string) => void;
  money?: boolean;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type">) {
  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      value={value}
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        const next = event.target.value;
        if (NUMBER_PATTERN.test(next) && (!money || MONEY_PATTERN.test(next))) onChange(next);
      }}
    />
  );
}
