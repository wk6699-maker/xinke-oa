/**
 * 类型与名录维护：费用类型、员工、成本类型、供应商（含联系方式）、日常支出类型与报销人的增删改。
 */
import { useEffect, useMemo, useState } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { AuditAction, CostItem, DailyExpense, RecordItem, SupplierDetails } from "../types/domain";
import { sortTextValues } from "../services/formatters";
import { usePagination } from "./usePagination";

export type TypeRegistryDomainCallbacks = {
  notify: (message: string) => void;
  recordAudit: (action: AuditAction, entity: string, summary: string, entityId?: string) => void;
  getCanManageFeeTypes: () => boolean;
  getCanManageEmployees: () => boolean;
  getCanManageCostTypes: () => boolean;
  getCanManageCostSuppliers: () => boolean;
  getCanManageDailyExpenseTypes: () => boolean;
  getCanManageActiveReimbursers: () => boolean;
};

export type TypeRegistryDomainDeps = {
  feeTypes: string[];
  employees: string[];
  costTypes: string[];
  suppliers: string[];
  supplierDetails: SupplierDetails;
  dailyExpenseTypes: string[];
  reimbursers: string[];
  records: RecordItem[];
  costs: CostItem[];
  dailyExpenses: DailyExpense[];
  setFeeTypes: Dispatch<SetStateAction<string[]>>;
  setEmployees: Dispatch<SetStateAction<string[]>>;
  setCostTypes: Dispatch<SetStateAction<string[]>>;
  setSuppliers: Dispatch<SetStateAction<string[]>>;
  setSupplierDetails: Dispatch<SetStateAction<SupplierDetails>>;
  setDailyExpenseTypes: Dispatch<SetStateAction<string[]>>;
  setReimbursers: Dispatch<SetStateAction<string[]>>;
  setRecords: Dispatch<SetStateAction<RecordItem[]>>;
  setCosts: Dispatch<SetStateAction<CostItem[]>>;
  callbacks: RefObject<TypeRegistryDomainCallbacks>;
};

export function useTypeRegistryDomain({
  feeTypes,
  employees,
  costTypes,
  suppliers,
  supplierDetails,
  dailyExpenseTypes,
  reimbursers,
  records,
  costs,
  dailyExpenses,
  setFeeTypes,
  setEmployees,
  setCostTypes,
  setSuppliers,
  setSupplierDetails,
  setDailyExpenseTypes,
  setReimbursers,
  setRecords,
  setCosts,
  callbacks,
}: TypeRegistryDomainDeps) {
  const [feeTypeModalOpen, setFeeTypeModalOpen] = useState(false);
  const [employeeModalOpen, setEmployeeModalOpen] = useState(false);
  const [costTypeModalOpen, setCostTypeModalOpen] = useState(false);
  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [supplierManagerSearch, setSupplierManagerSearch] = useState('');
  const [supplierManagerPage, setSupplierManagerPage] = useState(1);
  const [supplierManagerPageSize, setSupplierManagerPageSize] = useState(10);
  const [feeTypeName, setFeeTypeName] = useState("");
  const [editingFeeType, setEditingFeeType] = useState<string | null>(null);
  const [employeeName, setEmployeeName] = useState("");
  const [editingEmployee, setEditingEmployee] = useState<string | null>(null);
  const [costTypeName, setCostTypeName] = useState("");
  const [editingCostType, setEditingCostType] = useState<string | null>(null);
  const [supplierName, setSupplierName] = useState("");
  const [supplierContact, setSupplierContact] = useState("");
  const [supplierPhone, setSupplierPhone] = useState("");
  const [editingSupplier, setEditingSupplier] = useState<string | null>(null);
  const [dailyExpenseTypeName, setDailyExpenseTypeName] = useState("");
  const [editingDailyExpenseType, setEditingDailyExpenseType] = useState<
    string | null
  >(null);
  const [dailyExpenseTypeManagerOpen, setDailyExpenseTypeManagerOpen] =
    useState(false);
  const [reimburserName, setReimburserName] = useState("");
  const [editingReimburser, setEditingReimburser] = useState<string | null>(
    null,
  );
  const [reimburserManagerOpen, setReimburserManagerOpen] = useState(false);
  const [reimburserManagerScope, setReimburserManagerScope] = useState<
    "daily" | "cost"
  >("daily");

  const supplierManagerMatches = useMemo(() => {
    const query = supplierManagerSearch.trim().toLocaleLowerCase();
    return sortTextValues(suppliers.filter(name =>
      [name, supplierDetails[name]?.contact, supplierDetails[name]?.phone]
        .some(value => String(value || '').toLocaleLowerCase().includes(query)),
    ));
  }, [suppliers, supplierDetails, supplierManagerSearch]);
  const supplierManagerPageCount = Math.max(1, Math.ceil(supplierManagerMatches.length / supplierManagerPageSize));
  const supplierManagerCurrentPage = Math.min(supplierManagerPage, supplierManagerPageCount);
  const { entries: supplierManagerEntries } = usePagination(supplierManagerMatches, supplierManagerCurrentPage, supplierManagerPageSize);
  useEffect(() => {
    setSupplierManagerPage(supplierManagerCurrentPage);
  }, [supplierManagerCurrentPage]);
  useEffect(() => {
    if (supplierModalOpen) {
      setSupplierManagerSearch('');
      setSupplierManagerPage(1);
    }
  }, [supplierModalOpen]);
  useEffect(() => {
    if (!supplierModalOpen) return;
    const details = editingSupplier ? supplierDetails[editingSupplier] : undefined;
    setSupplierContact(details?.contact || "");
    setSupplierPhone(details?.phone || "");
  }, [supplierModalOpen, editingSupplier, supplierDetails]);
  const openDailyExpenseTypeManager = () => {
    closeReimburserManager();
    setDailyExpenseTypeManagerOpen(true);
  };
  const openDailyExpenseReimburserManager = () => {
    closeDailyExpenseTypeManager();
    setReimburserManagerScope("daily");
    setReimburserManagerOpen(true);
  };

  const notify = (message: string) => callbacks.current.notify(message);
  const recordAudit = (
    action: AuditAction,
    entity: string,
    summary: string,
    entityId?: string,
  ) => callbacks.current.recordAudit(action, entity, summary, entityId);
  const getCanManageFeeTypes = () => callbacks.current.getCanManageFeeTypes();
  const getCanManageEmployees = () => callbacks.current.getCanManageEmployees();
  const getCanManageCostTypes = () => callbacks.current.getCanManageCostTypes();
  const getCanManageCostSuppliers = () => callbacks.current.getCanManageCostSuppliers();
  const getCanManageDailyExpenseTypes = () => callbacks.current.getCanManageDailyExpenseTypes();
  const getCanManageActiveReimbursers = () => callbacks.current.getCanManageActiveReimbursers();

  function saveDailyExpenseListValue(kind: "type" | "reimburser") {
    if (
      kind === "type"
        ? !getCanManageDailyExpenseTypes()
        : !getCanManageActiveReimbursers()
    ) {
      notify(
        kind === "type"
          ? "当前角色没有费用类型管理权限"
          : "当前角色没有报销人管理权限",
      );
      return;
    }
    const isType = kind === "type";
    const value = (isType ? dailyExpenseTypeName : reimburserName).trim();
    const items = isType ? dailyExpenseTypes : reimbursers;
    const editing = isType ? editingDailyExpenseType : editingReimburser;
    if (!value || items.some((item) => item === value && item !== editing)) {
      notify("请输入不重复的名称");
      return;
    }
    if (editing) {
      const setter = isType ? setDailyExpenseTypes : setReimbursers;
      setter((current) =>
        sortTextValues(
          current.map((item) => (item === editing ? value : item)),
        ),
      );
      recordAudit(
        "update",
        isType ? "日常费用类型" : "报销人",
        `修改${isType ? "费用类型" : "报销人"}：${editing} -> ${value}`,
        editing,
      );
    } else {
      const setter = isType ? setDailyExpenseTypes : setReimbursers;
      setter((current) => sortTextValues([...current, value]));
      recordAudit(
        "create",
        isType ? "日常费用类型" : "报销人",
        `新增${isType ? "费用类型" : "报销人"}：${value}`,
        value,
      );
    }
    if (isType) {
      setDailyExpenseTypeName("");
      setEditingDailyExpenseType(null);
    } else {
      setReimburserName("");
      setEditingReimburser(null);
    }
  }
  function removeDailyExpenseListValue(
    kind: "type" | "reimburser",
    value: string,
  ) {
    if (
      kind === "type"
        ? !getCanManageDailyExpenseTypes()
        : !getCanManageActiveReimbursers()
    ) {
      notify(
        kind === "type"
          ? "当前角色没有费用类型管理权限"
          : "当前角色没有报销人管理权限",
      );
      return;
    }
    const isType = kind === "type";
    const used = dailyExpenses.some(
      (item) => (isType ? item.expenseType : item.reimburser) === value,
    );
    if (used) {
      notify("该分类已有日常费用记录，不能删除");
      return;
    }
    if (!confirm(`确定删除“${value}”吗？`)) return;
    (isType ? setDailyExpenseTypes : setReimbursers)((current) =>
      current.filter((item) => item !== value),
    );
    recordAudit(
      "delete",
      isType ? "日常费用类型" : "报销人",
      `删除${isType ? "费用类型" : "报销人"}：${value}`,
      value,
    );
  }
  function closeDailyExpenseTypeManager() {
    setDailyExpenseTypeManagerOpen(false);
    setEditingDailyExpenseType(null);
    setDailyExpenseTypeName("");
  }
  function closeReimburserManager() {
    setReimburserManagerOpen(false);
    setEditingReimburser(null);
    setReimburserName("");
  }
  function addFeeType() {
    if (!getCanManageFeeTypes()) {
      notify("当前角色没有费用类型管理权限");
      return;
    }
    const name = feeTypeName.trim();
    if (!name || feeTypes.includes(name)) return;
    const id = `fee-type-${Date.now()}`;
    setFeeTypes((current) =>
      current.includes(name) ? current : sortTextValues([...current, name]),
    );
    setFeeTypeName("");
    recordAudit("create", "费用类型", `新增费用类型：${name}`, id);
    notify("费用类型已添加");
  }
  function saveFeeTypeEdit() {
    if (!getCanManageFeeTypes()) {
      notify("当前角色没有费用类型管理权限");
      return;
    }
    const name = feeTypeName.trim();
    if (
      !editingFeeType ||
      !name ||
      (feeTypes.includes(name) && name !== editingFeeType)
    )
      return;
    setFeeTypes((current) =>
      sortTextValues(
        current.map((type) => (type === editingFeeType ? name : type)),
      ),
    );
    setRecords((current) =>
      current.map((record) =>
        record.feeType === editingFeeType
          ? { ...record, feeType: name }
          : record,
      ),
    );
    recordAudit(
      "update",
      "费用类型",
      `修改费用类型：${editingFeeType} -> ${name}`,
      editingFeeType,
    );
    setFeeTypeName("");
    setEditingFeeType(null);
    notify("费用类型已更新");
  }
  function removeFeeType(type: string) {
    if (!getCanManageFeeTypes()) {
      notify("当前角色没有费用类型管理权限");
      return;
    }
    if (records.some((record) => record.feeType === type)) {
      notify("该费用类型已有记录，不能删除");
      return;
    }
    if (!confirm("确定删除该费用类型吗？")) return;
    setFeeTypes((current) => current.filter((item) => item !== type));
    if (editingFeeType === type) {
      setEditingFeeType(null);
      setFeeTypeName("");
    }
    recordAudit("delete", "费用类型", `删除费用类型：${type}`, type);
    notify("费用类型已删除");
  }
  function addEmployee() {
    if (!getCanManageEmployees()) {
      notify("当前角色没有员工管理权限");
      return;
    }
    const name = employeeName.trim();
    if (!name || employees.includes(name)) return;
    const id = `employee-${Date.now()}`;
    setEmployees((current) => sortTextValues([...current, name]));
    setEmployeeName("");
    recordAudit("create", "员工", `新增员工：${name}`, id);
    notify("员工已添加");
  }
  function saveEmployeeEdit() {
    if (!getCanManageEmployees()) {
      notify("当前角色没有员工管理权限");
      return;
    }
    const name = employeeName.trim();
    if (
      !editingEmployee ||
      !name ||
      (employees.includes(name) && name !== editingEmployee)
    )
      return;
    setEmployees((current) =>
      sortTextValues(
        current.map((employee) =>
          employee === editingEmployee ? name : employee,
        ),
      ),
    );
    setRecords((current) =>
      current.map((record) =>
        record.employee === editingEmployee
          ? { ...record, employee: name }
          : record,
      ),
    );
    recordAudit(
      "update",
      "员工",
      `修改员工：${editingEmployee} -> ${name}`,
      editingEmployee,
    );
    setEmployeeName("");
    setEditingEmployee(null);
    notify("员工已更新");
  }
  function removeEmployee(employee: string) {
    if (!getCanManageEmployees()) {
      notify("当前角色没有员工管理权限");
      return;
    }
    if (records.some((record) => record.employee === employee)) {
      notify("该员工已有费用明细，不能删除");
      return;
    }
    if (!confirm("确定删除该员工吗？")) return;
    setEmployees((current) => current.filter((item) => item !== employee));
    if (editingEmployee === employee) {
      setEditingEmployee(null);
      setEmployeeName("");
    }
    recordAudit("delete", "员工", `删除员工：${employee}`, employee);
    notify("员工已删除");
  }
  function addCostType() {
    if (!getCanManageCostTypes()) {
      notify("当前角色没有成本明细费用类型管理权限");
      return;
    }
    const name = costTypeName.trim();
    if (!name || costTypes.includes(name)) return;
    const id = `cost-type-${Date.now()}`;
    setCostTypes((current) => [...current, name]);
    setCostTypeName("");
    recordAudit("create", "成本明细费用类型", `新增费用类型：${name}`, id);
    notify("成本明细费用类型已添加");
  }
  function saveCostTypeEdit() {
    if (!getCanManageCostTypes()) {
      notify("当前角色没有成本明细费用类型管理权限");
      return;
    }
    const name = costTypeName.trim();
    if (
      !editingCostType ||
      !name ||
      (costTypes.includes(name) && name !== editingCostType)
    )
      return;
    setCostTypes((current) =>
      current.map((type) => (type === editingCostType ? name : type)),
    );
    setCosts((current) =>
      current.map((cost) =>
        cost.costType === editingCostType ? { ...cost, costType: name } : cost,
      ),
    );
    recordAudit(
      "update",
      "利润分析表费用类型",
      `修改费用类型：${editingCostType} -> ${name}`,
      editingCostType,
    );
    setCostTypeName("");
    setEditingCostType(null);
    notify("成本明细费用类型已更新");
  }
  function removeCostType(type: string) {
    if (!getCanManageCostTypes()) {
      notify("当前角色没有成本明细费用类型管理权限");
      return;
    }
    if (costs.some((cost) => cost.costType === type)) {
      notify("该费用类型已有利润分析记录，不能删除");
      return;
    }
    if (!confirm("确定删除该成本明细费用类型吗？")) return;
    setCostTypes((current) => current.filter((item) => item !== type));
    if (editingCostType === type) {
      setEditingCostType(null);
      setCostTypeName("");
    }
    recordAudit("delete", "成本明细费用类型", `删除费用类型：${type}`, type);
    notify("成本明细费用类型已删除");
  }
  function addSupplier() {
    if (!getCanManageCostSuppliers()) {
      notify("当前角色没有供应商管理权限");
      return;
    }
    const name = supplierName.trim();
    if (!name || suppliers.includes(name)) return;
    const id = `supplier-${Date.now()}`;
    setSuppliers((current) => sortTextValues([...current, name]));
    setSupplierDetails((current) => ({
      ...current,
      [name]: { contact: supplierContact.trim(), phone: supplierPhone.trim() },
    }));
    setSupplierName("");
    setSupplierContact("");
    setSupplierPhone("");
    recordAudit("create", "供应商", `新增供应商：${name}`, id);
    notify("供应商已添加");
  }
  function saveSupplierEdit() {
    if (!getCanManageCostSuppliers()) {
      notify("当前角色没有供应商管理权限");
      return;
    }
    const name = supplierName.trim();
    if (
      !editingSupplier ||
      !name ||
      (suppliers.includes(name) && name !== editingSupplier)
    )
      return;
    setSuppliers((current) =>
      sortTextValues(
        current.map((item) => (item === editingSupplier ? name : item)),
      ),
    );
    setCosts((current) =>
      current.map((cost) =>
        !cost.sourceId && cost.supplier === editingSupplier ? { ...cost, supplier: name } : cost,
      ),
    );
    setSupplierDetails((current) => {
      const next = { ...current };
      delete next[editingSupplier];
      next[name] = {
        contact: supplierContact.trim(),
        phone: supplierPhone.trim(),
      };
      return next;
    });
    recordAudit(
      "update",
      "供应商",
      `修改供应商：${editingSupplier} -> ${name}`,
      editingSupplier,
    );
    setSupplierName("");
    setSupplierContact("");
    setSupplierPhone("");
    setEditingSupplier(null);
    notify("供应商已更新");
  }
  function removeSupplier(name: string) {
    if (!getCanManageCostSuppliers()) {
      notify("当前角色没有供应商管理权限");
      return;
    }
    if (costs.some((cost) => cost.supplier === name)) {
      notify("该供应商已有成本明细，不能删除");
      return;
    }
    if (!confirm(`确定删除供应商“${name}”吗？`)) return;
    setSuppliers((current) => current.filter((item) => item !== name));
    setSupplierDetails((current) => {
      const next = { ...current };
      delete next[name];
      return next;
    });
    if (editingSupplier === name) {
      setEditingSupplier(null);
      setSupplierName("");
      setSupplierContact("");
      setSupplierPhone("");
    }
    recordAudit("delete", "供应商", `删除供应商：${name}`, name);
    notify("供应商已删除");
  }

  return {
    feeTypeModalOpen,
    setFeeTypeModalOpen,
    employeeModalOpen,
    setEmployeeModalOpen,
    costTypeModalOpen,
    setCostTypeModalOpen,
    supplierModalOpen,
    setSupplierModalOpen,
    supplierManagerSearch,
    setSupplierManagerSearch,
    supplierManagerPage,
    setSupplierManagerPage,
    supplierManagerPageSize,
    setSupplierManagerPageSize,
    feeTypeName,
    setFeeTypeName,
    editingFeeType,
    setEditingFeeType,
    employeeName,
    setEmployeeName,
    editingEmployee,
    setEditingEmployee,
    costTypeName,
    setCostTypeName,
    editingCostType,
    setEditingCostType,
    supplierName,
    setSupplierName,
    supplierContact,
    setSupplierContact,
    supplierPhone,
    setSupplierPhone,
    editingSupplier,
    setEditingSupplier,
    dailyExpenseTypeName,
    setDailyExpenseTypeName,
    editingDailyExpenseType,
    setEditingDailyExpenseType,
    dailyExpenseTypeManagerOpen,
    setDailyExpenseTypeManagerOpen,
    reimburserName,
    setReimburserName,
    editingReimburser,
    setEditingReimburser,
    reimburserManagerOpen,
    setReimburserManagerOpen,
    reimburserManagerScope,
    setReimburserManagerScope,
    closeDailyExpenseTypeManager,
    closeReimburserManager,
    addFeeType,
    saveFeeTypeEdit,
    removeFeeType,
    addEmployee,
    saveEmployeeEdit,
    removeEmployee,
    addCostType,
    saveCostTypeEdit,
    removeCostType,
    addSupplier,
    saveSupplierEdit,
    removeSupplier,
    saveDailyExpenseListValue,
    removeDailyExpenseListValue,
    supplierManagerMatches,
    supplierManagerPageCount,
    supplierManagerCurrentPage,
    supplierManagerEntries,
    openDailyExpenseTypeManager,
    openDailyExpenseReimburserManager,
  };
}