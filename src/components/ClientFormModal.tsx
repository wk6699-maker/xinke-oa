/**
 * 客户信息编辑弹窗：新增或修改客户的公司名称、联系人、联系方式、所在地区与客户类型。
 */
import type { Dispatch, RefObject, SetStateAction } from "react";
import { Check } from "lucide-react";
import { Modal } from "./Common";
import type { Client, ClientGroup, RegionCatalog } from "../types/domain";
import type { ClientForm } from "../hooks/useClientOperations";

export default function ClientFormModal({
  clientModal,
  setClientModal,
  formClient,
  setFormClient,
  regionCatalog,
  clients,
  clientGroups,
  inventoryClientClosed,
  inventoryClientCreated,
  onSave,
}: {
  clientModal: Client | "new" | null;
  setClientModal: Dispatch<SetStateAction<Client | "new" | null>>;
  formClient: ClientForm;
  setFormClient: Dispatch<SetStateAction<ClientForm>>;
  regionCatalog: RegionCatalog;
  clients: Client[];
  clientGroups: ClientGroup[];
  inventoryClientClosed: RefObject<(() => void) | null>;
  inventoryClientCreated: RefObject<((client: Client) => void) | null>;
  onSave: () => void;
}) {
  if (!clientModal) return null;
  return (
    <Modal
      title={clientModal === "new" ? "添加客户" : "编辑客户"}
      onClose={() => { setClientModal(null); inventoryClientClosed.current?.(); inventoryClientClosed.current = null; inventoryClientCreated.current = null; }}
    >
      <div className="form-grid">
        <label>
          公司名称
          <input
            value={formClient.company}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setFormClient((current) => ({ ...current, company: value }));
            }}
            placeholder="请输入公司名称"
          />
        </label>
        <label>
          客户姓名
          <input
            value={formClient.name}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setFormClient((current) => ({ ...current, name: value }));
            }}
            placeholder="例如：张伟"
          />
        </label>
        <label>
          联系电话
          <input
            value={formClient.phone}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setFormClient((current) => ({ ...current, phone: value }));
            }}
          />
        </label>
        <label>
          微信号码
          <input
            type="text"
            value={formClient.email}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setFormClient((current) => ({ ...current, email: value }));
            }}
          />
        </label>
        <label>
          省份/直辖市
          <select
            value={formClient.province}
            onChange={(e) => {
              const province = e.currentTarget.value;
              const city =
                Object.keys(regionCatalog[province] || {})[0] || "";
              const district =
                (regionCatalog[province]?.[city] || [])[0] || "";
              setFormClient((current) => ({
                ...current,
                province,
                city,
                district,
              }));
            }}
          >
            <option value="">请选择省份/直辖市</option>
            {[
              ...new Set([
                ...Object.keys(regionCatalog),
                ...(clients
                  .map((client) => client.province)
                  .filter(Boolean) as string[]),
              ]),
            ].map((province) => (
              <option key={province} value={province}>
                {province}
              </option>
            ))}
          </select>
        </label>
        <label>
          地市
          <select
            value={formClient.city}
            onChange={(e) => {
              const city = e.currentTarget.value;
              const district =
                (regionCatalog[formClient.province]?.[city] ||
                  (clients
                    .filter(
                      (client) =>
                        client.province === formClient.province &&
                        client.city === city,
                    )
                    .map((client) => client.district)
                    .filter(Boolean) as string[]))[0] || "";
              setFormClient((current) => ({ ...current, city, district }));
            }}
          >
            <option value="">请选择地市</option>
            {[
              ...new Set([
                ...Object.keys(regionCatalog[formClient.province] || {}),
                ...(clients
                  .filter(
                    (client) => client.province === formClient.province,
                  )
                  .map((client) => client.city)
                  .filter(Boolean) as string[]),
              ]),
            ].map((city) => (
              <option key={city} value={city}>
                {city}
              </option>
            ))}
          </select>
        </label>
        <label>
          区/县
          <select
            value={formClient.district}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setFormClient((current) => ({ ...current, district: value }));
            }}
          >
            <option value="">请选择区/县</option>
            {[
              ...new Set([
                ...(regionCatalog[formClient.province]?.[formClient.city] ||
                  []),
                ...(clients
                  .filter(
                    (client) =>
                      client.province === formClient.province &&
                      client.city === formClient.city,
                  )
                  .map((client) => client.district)
                  .filter(Boolean) as string[]),
              ]),
            ].map((district) => (
              <option key={district} value={district}>
                {district}
              </option>
            ))}
          </select>
        </label>
        <label>
          客户类型
          <select
            value={formClient.customerTypeId}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setFormClient((current) => ({
                ...current,
                customerTypeId: value,
                groupId: value,
              }));
            }}
          >
            <option value="">请选择客户类型</option>
            {clientGroups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="modal-actions">
        <button
          className="secondary-btn"
          onClick={() => { setClientModal(null); inventoryClientClosed.current?.(); inventoryClientClosed.current = null; inventoryClientCreated.current = null; }}
        >
          取消
        </button>
        <button className="primary-btn" onClick={onSave}>
          <Check size={16} />
          保存客户
        </button>
      </div>
    </Modal>
  );
}
