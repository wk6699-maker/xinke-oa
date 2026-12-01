/**
 * 定时邮件发送设置页：配置待收款提醒的发送频率、发送日、发送时间与收件邮箱，并支持试发测试邮件。
 */
import { Check, ChevronDown, Mail } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { EmailFrequency, EmailSchedule, EmailServiceStatus } from "../types/domain";

const weekDayOptions = [
  { value: 1, label: "周一" },
  { value: 2, label: "周二" },
  { value: 3, label: "周三" },
  { value: 4, label: "周四" },
  { value: 5, label: "周五" },
  { value: 6, label: "周六" },
  { value: 7, label: "周日" },
];
const monthDayOptions = Array.from({ length: 31 }, (_, index) => index + 1);

export default function EmailSchedulePage({
  collapsed,
  onToggle,
  schedule,
  onScheduleChange,
  recipientsInput,
  onRecipientsChange,
  serviceStatus,
  canManage,
  onSave,
  onTestSend,
}: {
  collapsed: boolean;
  onToggle: () => void;
  schedule: EmailSchedule;
  onScheduleChange: Dispatch<SetStateAction<EmailSchedule>>;
  recipientsInput: string;
  onRecipientsChange: Dispatch<SetStateAction<string>>;
  serviceStatus: EmailServiceStatus;
  canManage: boolean;
  onSave: () => void;
  onTestSend: () => void;
}) {
  return (
    <section
      className={
        "email-schedule panel " +
        (collapsed ? "is-collapsed" : "")
      }
    >
      <div className="panel-head">
        <button
          className="panel-collapse-head"
          onClick={onToggle}
          aria-expanded={!collapsed}
        >
          <div>
            <h3>定时邮件发送</h3>
            <span>将预计支付时间 10 天内或已逾期的待收款提醒发送到指定邮箱</span>
          </div>
          <ChevronDown size={17} />
        </button>
        <Mail size={18} />
      </div>
      <div className="email-schedule-form">
        <label className="password-change-option">
          <span>启用定时发送</span>
          <input
            type="checkbox"
            checked={schedule.enabled}
            onChange={(event) =>
              onScheduleChange((current) => ({
                ...current,
                enabled: event.target.checked,
              }))
            }
            disabled={!canManage}
          />
          <i />
        </label>
        <label>
          发送频率
          <select
            value={schedule.frequency}
            onChange={(event) =>
              onScheduleChange((current) => ({
                ...current,
                frequency: event.target.value as EmailFrequency,
              }))
            }
            disabled={!canManage}
          >
            <option value="daily">每天</option>
            <option value="weekly">每周</option>
            <option value="monthly">每月</option>
          </select>
        </label>
        {schedule.frequency === "weekly" && (
          <label>
            每周发送日
            <select
              value={schedule.weekDay ?? 1}
              onChange={(event) =>
                onScheduleChange((current) => ({
                  ...current,
                  weekDay: Number(event.target.value),
                }))
              }
              disabled={!canManage}
            >
              {weekDayOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {schedule.frequency === "monthly" && (
          <label>
            每月发送日
            <select
              value={schedule.monthDay ?? 1}
              onChange={(event) =>
                onScheduleChange((current) => ({
                  ...current,
                  monthDay: Number(event.target.value),
                }))
              }
              disabled={!canManage}
            >
              {monthDayOptions.map((day) => (
                <option key={day} value={day}>
                  {day}号
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          发送时间
          <input
            type="time"
            value={schedule.sendTime}
            onChange={(event) =>
              onScheduleChange((current) => ({
                ...current,
                sendTime: event.target.value,
              }))
            }
            disabled={!canManage}
          />
        </label>
        <label className="full">
          收件邮箱
          <input
            value={recipientsInput}
            onChange={(event) =>
              onRecipientsChange(event.target.value)
            }
            disabled={!canManage}
            placeholder="多个邮箱用逗号、分号或空格分隔"
          />
        </label>
      </div>
      <div className="email-schedule-actions">
        <button
          className="secondary-btn"
          onClick={onSave}
          disabled={!canManage}
        >
          <Check size={15} />
          保存设置
        </button>
        <button
          className="primary-btn"
          onClick={onTestSend}
          disabled={!canManage}
        >
          <Mail size={15} />
          测试发送
        </button>
      </div>
      <div className="permission-note">
        <Mail size={18} />
        <div>
          <strong>
            {schedule.enabled ? "定时发送已启用" : "定时发送未启用"}
          </strong>
          <span>
            {serviceStatus.configured
              ? `服务器SMTP已配置${serviceStatus.from ? `（发件人：${serviceStatus.from}）` : ""}。测试邮件立即发送，定时任务由后台服务执行，网页关闭后仍然有效。`
              : "服务器SMTP尚未配置。请在正式服务器环境变量中补充企业邮箱SMTP信息后，再使用测试发送和定时发送。"}
          </span>
        </div>
      </div>
    </section>
  );
}
