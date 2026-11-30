// 侧栏客户分组树（#19 批 6c）：从 App.tsx 的 renderClientGroup 抽出，行为不变。
import type { Client, ClientGroup, ClientSubgroup } from "../types/domain";
import { sortClientsByNameLength } from "../services/formatters";

type Props = {
  group: ClientGroup;
  clients: Client[];
  subgroups: ClientSubgroup[];
  selectedId?: string;
  active: string;
  searchActive: boolean;
  expandedGroups: string[];
  expandedSubgroups: string[];
  onToggleGroup: (groupId: string, expanded: boolean, subgroupIds: string[]) => void;
  onToggleSubgroup: (subgroupId: string, expanded: boolean) => void;
  onSelectClient: (clientId: string) => void;
};

export default function ClientGroupTree({
  group,
  clients,
  subgroups,
  selectedId,
  active,
  searchActive,
  expandedGroups,
  expandedSubgroups,
  onToggleGroup,
  onToggleSubgroup,
  onSelectClient,
}: Props) {
  const groupClients = clients.filter((client) => client.groupId === group.id);
  const expanded = searchActive || expandedGroups.includes(group.id);

  const renderClient = (client: Client) => (
    <button
      className={
        "sub-client " +
        (selectedId === client.id && active === "clients" ? "active" : "")
      }
      key={client.id}
      onClick={() => onSelectClient(client.id)}
    >
      <span>
        <strong>{client.company}</strong>
      </span>
    </button>
  );

  return (
    <div className="client-group" key={group.id}>
      <button
        className="group-label"
        onClick={() => onToggleGroup(group.id, expanded, subgroups.map((subgroup) => subgroup.id))}
        aria-expanded={expanded}
      >
        {group.name}
        <span>{groupClients.length}</span>
      </button>
      {expanded &&
        (subgroups.length
          ? subgroups.map((subgroup) => {
              const subgroupClients = sortClientsByNameLength(
                groupClients.filter((client) => client.subgroupId === subgroup.id),
              );
              const subgroupExpanded =
                searchActive || expandedSubgroups.includes(subgroup.id);
              return (
                <div className="sub-client-group" key={subgroup.id}>
                  <button
                    className="sub-client-group-label"
                    onClick={() => onToggleSubgroup(subgroup.id, subgroupExpanded)}
                    aria-expanded={subgroupExpanded}
                  >
                    {subgroup.name}
                    <span>{subgroupClients.length}</span>
                  </button>
                  {subgroupExpanded && subgroupClients.map(renderClient)}
                </div>
              );
            })
          : sortClientsByNameLength(groupClients).map(renderClient))}
    </div>
  );
}
