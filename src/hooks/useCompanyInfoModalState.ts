/**
 * 公司信息弹窗状态（P2-8c）：把 App.tsx 中公司信息弹窗相关的 6 个 useState 收拢到独立 hooks 模块。
 * 保持原字段名返回，App 解构后语义不变。
 */
import { useState } from 'react';

export function useCompanyInfoModalState() {
  const [revealedCompanyInfoPasswords, setRevealedCompanyInfoPasswords] = useState<Record<string, string>>({});
  const [companyInfoModalOpen, setCompanyInfoModalOpen] = useState(false);
  const [editingCompanyInfoId, setEditingCompanyInfoId] = useState<string | null>(null);
  const [companyInfoForm, setCompanyInfoForm] = useState({ name: '', username: '', password: '', url: '', note: '' });
  const [companyInfoPasswordConfirm, setCompanyInfoPasswordConfirm] = useState('');

  return {
    revealedCompanyInfoPasswords,
    setRevealedCompanyInfoPasswords,
    companyInfoModalOpen,
    setCompanyInfoModalOpen,
    editingCompanyInfoId,
    setEditingCompanyInfoId,
    companyInfoForm,
    setCompanyInfoForm,
    companyInfoPasswordConfirm,
    setCompanyInfoPasswordConfirm,
  };
}
