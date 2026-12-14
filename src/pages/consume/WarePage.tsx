import { WareWorkspace } from './wareShared';

/**
 * 900205 商品档案。
 *
 * 面向小卖部、超市等按商品结算的消费点：类别与菜谱共用 XF_WareType（Type_Mode 区分），
 * 明细靠 System_No=XF 与菜谱区分。因此本页与菜谱设置是「同一模型的两个视图」，
 * 差异在默认子系统、默认类别用途与条码字段的可见性。
 */
export default function ConsumeWarePage() {
  return (
    <WareWorkspace
      systemNo="XF"
      usage="goods"
      title="菜品与商品档案"
      itemLabel="商品"
      permPrefix="ware"
      description={
        '商品视图（System_No=XF）：菜品与商品共用一套表，本页维护商品类别与商品信息\n' +
        '商品靠条码结算，条码唯一性在录入时预检\n' +
        '不含库存与进销存；商品下发复用终端下发链路，与菜谱同一套接口'
      }
    />
  );
}
