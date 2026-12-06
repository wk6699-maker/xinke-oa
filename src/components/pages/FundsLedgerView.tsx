/**
 * 资金账户管理视图：懒加载 FundsAccounts，供 App 装配层挂载。
 */
import { lazy } from 'react';
import { DeferredModule } from '../DeferredModule';
import type { User, PermissionKey } from '../../types/domain';
import type { FundsSource } from '../../types/funds';

const FundsAccounts = lazy(() => import('../FundsAccounts').then(module => ({ default: module.FundsAccounts })));

export function FundsLedgerView({ session, users, permissions, onOpenSource }: {
  session: User;
  users: User[];
  permissions: PermissionKey[];
  onOpenSource?: (source: FundsSource, record: FundsSource['records'][number]) => void;
}) {
  return (
    <DeferredModule name="资金账户管理">
      <FundsAccounts key={session.id} session={session} users={users} permissions={permissions} onOpenSource={onOpenSource} />
    </DeferredModule>
  );
}
