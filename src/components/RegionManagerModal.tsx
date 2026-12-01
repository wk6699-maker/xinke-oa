/**
 * 地区分类管理弹窗：维护省市级联的地区分类，增删改后同步到筛选与客户资料。
 */
import { Check, Edit3, Plus, Trash2 } from "lucide-react";
import type { RegionCatalog, RegionLevel } from "../types/domain";
import { sortTextValues } from "../services/formatters";
import { Modal } from "./Common";

export function RegionManagerModal({
  manager,
  items,
  regionCatalog,
  regionLevelLabels,
  regionName,
  editingRegionName,
  canManage,
  onClose,
  onParentChange,
  onNameChange,
  onEdit,
  onRemove,
  onSave,
}: {
  manager: { level: RegionLevel; province: string; city: string };
  items: string[];
  regionCatalog: RegionCatalog;
  regionLevelLabels: Record<RegionLevel, string>;
  regionName: string;
  editingRegionName: string | null;
  canManage: boolean;
  onClose: () => void;
  onParentChange: (field: "province" | "city", value: string) => void;
  onNameChange: (value: string) => void;
  onEdit: (name: string) => void;
  onRemove: (name: string) => void;
  onSave: () => void;
}) {
  const provinces = sortTextValues(Object.keys(regionCatalog));
  const cities = sortTextValues(
    Object.keys(regionCatalog[manager.province] || {}),
  );
  const sortedItems = sortTextValues(items);
  return (
    <Modal
      title={`${regionLevelLabels[manager.level]}管理`}
      onClose={onClose}
      className="region-manager-modal"
    >
      <div className="region-manager-context">
        <strong>独立管理{regionLevelLabels[manager.level]}分类</strong>
        <span>新增或修改后会同步到筛选和客户资料。</span>
      </div>
      {manager.level !== "province" && (
        <label className="region-manager-parent">
          所属省份/直辖市
          <select
            value={manager.province}
            onChange={(event) => onParentChange("province", event.target.value)}
            disabled={!canManage}
          >
            {provinces.map((province) => (
              <option key={province} value={province}>
                {province}
              </option>
            ))}
          </select>
        </label>
      )}
      {manager.level === "district" && (
        <label className="region-manager-parent">
          所属地市
          <select
            value={manager.city}
            onChange={(event) => onParentChange("city", event.target.value)}
            disabled={!canManage}
          >
            {cities.map((city) => (
              <option key={city} value={city}>
                {city}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="region-manager-list">
        {sortedItems.map((item) => (
          <div className="region-manager-row" key={item}>
            <strong>{item}</strong>
            <div className="region-manager-actions">
              <button
                className="icon-btn"
                onClick={() => onEdit(item)}
                disabled={!canManage}
                aria-label={`编辑${item}`}
                title={`编辑${item}`}
              >
                <Edit3 size={15} />
              </button>
              <button
                className="icon-btn danger"
                onClick={() => onRemove(item)}
                disabled={!canManage}
                aria-label={`删除${item}`}
                title={`删除${item}`}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        ))}
        {!items.length && <div className="empty">暂无分类，请先添加</div>}
      </div>
      <div className="region-manager-add">
        <input
          value={regionName}
          onChange={(event) => onNameChange(event.target.value)}
          disabled={!canManage}
          placeholder={
            editingRegionName
              ? `修改${regionLevelLabels[manager.level]}名称`
              : `新增${regionLevelLabels[manager.level]}名称`
          }
        />
        <button
          className="secondary-btn"
          onClick={onSave}
          disabled={!canManage}
        >
          {editingRegionName ? <Check size={15} /> : <Plus size={15} />}
          {editingRegionName ? "保存修改" : "添加分类"}
        </button>
      </div>
      <div className="modal-actions">
        <button className="primary-btn" onClick={onClose}>
          <Check size={16} />
          完成
        </button>
      </div>
    </Modal>
  );
}
