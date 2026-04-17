# erc20-shop-contract

## 核心业务流程

### 步骤1：ETH → USDT（在 Uniswap/钱包里完成）

用户自己操作，跟我们的合约无关  
ETH 是原生代币，不是 ERC20，不需要 approve

### 步骤2：USDT → 购买商品（在我们 DApp 里）

这里才需要 approve！

## 为什么购买商品需要 approve？

这是 ERC20 的安全机制：

❌ 合约不能直接拿走你的 USDT：  
`ProductStore.buyProduct()`  
→ 内部想调用 `usdt.transfer(owner, price)`  
→ 失败！合约没权限动你的代币

✅ 正确流程：  
① 你调用 `usdt.approve(ProductStore地址, 金额)`  
   = "我授权 ProductStore 最多花我 X 个 USDT"

② 你调用 `ProductStore.buyProduct(id)`  
   → 合约内部调用 `usdt.transferFrom(你, owner, price)`  
   = 合约用你授权的额度来划转

```solidity
// ERC20 合约内部维护一张表：
mapping(owner => mapping(spender => amount)) allowances;

// approve 就是往这张表写数据：
usdt.approve(ProductStore, 100e6);
// allowances[你的地址][ProductStore地址] = 100 USDT

// transferFrom 就是从这张表扣减：
usdt.transferFrom(你, 收款方, 50e6);
// allowances[你的地址][ProductStore地址] -= 50 USDT
```

## DApp、USDT合约、ProductStore合约 三者交互关系

```text
┌─────────────┐     ┌──────────────────┐     ┌──────────────────┐
│    用户      │     │   USDT合约        │     │  ProductStore合约 │
│  (你的钱包)  │     │  (ERC20标准合约)  │     │  (我们开发的合约) │
│             │     │                  │     │                  │
│ balances:   │     │ balances:        │     │ products: [...]  │
│  你: 100U   │     │  你: 100U        │     │ owner: 0x...     │
│             │     │  allowances:     │     │                  │
│             │     │   你→Store: 0U   │     │                  │
└─────────────┘     └──────────────────┘     └──────────────────┘
```

## 交互过程拆解

### 第一步：approve 之前尝试直接买（为什么会失败）

```text
用户                    ProductStore合约              USDT合约
 │                            │                          │
 │── buyProduct(id) ─────────>│                          │
 │                            │                          │
 │                            │── transferFrom(你,owner,50U)─>│
 │                            │                          │
 │                            │                          │检查 allowances[你][Store]
 │                            │                          │= 0U < 50U
 │                            │                          │
 │                            │<── ❌ revert("allowance不足")─│
 │                            │                          │
 │<── 交易失败 ───────────────│                          │
```

### 第二步：先 approve

```text
用户                    ProductStore合约              USDT合约
 │                            │                          │
 │── usdt.approve(Store, 100U)────────────────────────>  │
 │                            │                          │写入:
 │                            │                          │allowances[你][Store] = 100U
 │                            │                          │
 │<── ✅ 成功 ─────────────────────────────────────────  │
```

此时 USDT合约内部状态：

```text
balances:
  你的地址   → 100U   (余额不变！approve不扣钱)
  Store地址  → 0U

allowances:
  你→Store   → 100U   (授权额度)
```

### 第三步：buyProduct 成功执行

```text
用户                    ProductStore合约              USDT合约
 │                            │                          │
 │── buyProduct(id) ─────────>│                          │
 │                            │                          │
 │                            │── transferFrom(你,owner,50U)─>│
 │                            │                          │
 │                            │                          │检查 allowances[你][Store]
 │                            │                          │= 100U >= 50U ✅
 │                            │                          │
 │                            │                          │执行:
 │                            │                          │balances[你] -= 50U
 │                            │                          │balances[owner] += 50U
 │                            │                          │allowances[你][Store] -= 50U
 │                            │                          │→ 变成 50U
 │                            │                          │
 │                            │<── ✅ 成功 ──────────────│
 │<── 购买成功 ───────────────│                          │
```

执行后 USDT合约内部状态：

```text
balances:
  你的地址    → 50U   (扣了50U)
  owner地址   → 50U   (收到50U)

allowances:
  你→Store    → 50U   (剩余额度)
```

## 关键点总结

### approve 的本质：

不是转账！不扣你的钱！  
只是在 USDT合约里登记一条记录：  
"我允许 Store合约 最多花我 100U"

### transferFrom 的本质：

Store合约 凭这个记录去 USDT合约 划钱  
USDT合约 核查额度 → 扣余额 → 减额度

### 为什么要这样设计？

合约代码是公开的，任何人可以调用  
如果合约能直接转你的钱，那太危险了  
必须你主动 approve，才给合约划款权限  
这是 ERC20 的核心安全设计

## 合约之间的调用关系

```text
你的EOA (0xABC)
    │
    │  call buyProduct(1)
    ▼
ProductStore合约 (0xSTORE)
    │  此时 msg.sender = 0xABC (你)
    │
    │  ProductStore 代码里写死了：
    │  usdt.transferFrom(msg.sender, owner, price)
    │                    ↑
    │               就是你的EOA地址
    │
    │  call transferFrom(0xABC, owner, 50U)
    ▼
USDT合约 (0xUSDT)
    │  此时 msg.sender = 0xSTORE (ProductStore)
    │
    │  检查 allowances[0xABC][0xSTORE] >= 50U
    │                   ↑        ↑
    │               from参数  msg.sender(调用者)
    └── 这就是为什么approve要授权给Store地址
```

## 本地钱包 和 USDT合约 的关系

余额不在你本地！

```text
你的钱包（MetaMask）
   │
   │  只存了一把私钥 🔑
   │  私钥 → 推导出 → 你的地址 0xABC
   │
   │  余额显示？→ 实时去链上读取
   ▼

USDT合约 (链上)
   balances mapping:
   ┌─────────────────────────┐
   │  0xABC  →  100U         │  ← 你的余额存在这里
   │  0xDEF  →  200U         │
   │  0xGHI  →   50U         │
   └─────────────────────────┘
```

你的余额永远存在 USDT 合约的 mapping 里，不在本地。

## 六个操作分别找谁

操作                        找谁                    读/写

① 查你的 USDT 余额    →   USDT合约               读  
   `balanceOf(你的地址)`

② 查已授权额度        →   USDT合约               读  
   `allowance(你, Store地址)`

③ 查商品列表          →   ProductStore合约        读  
   `getAllProducts()`

④ 授权(approve)       →   USDT合约               写  
   `approve(Store地址, 金额)`

⑤ 购买(buy)           →   ProductStore合约        写  
   `buyProduct(id)`  
   → Store内部再去找USDT合约做transferFrom

## 关键理解

### 本地钱包的作用：

✅ 存私钥（用来签名交易）  
✅ 签名 → 证明"这笔交易是我发的"  
❌ 不存余额  
❌ 不存授权记录

### USDT合约的作用：

✅ 存所有人的余额 (`balances mapping`)  
✅ 存所有授权记录 (`allowances mapping`)  
✅ 执行转账逻辑

### ProductStore合约的作用：

✅ 存商品列表  
✅ 存购买记录  
✅ 购买时调用USDT合约划款

## USDT合约的核心数据结构

USDT合约 内部就两张核心表：

```text
balances:
  任意地址(EOA或合约) → 余额

allowances:
  任意地址 → 任意地址 → 授权额度
```

所有 USDT 相关的数据全在这两个 mapping 里：

你的余额            → `balances[你]`  
owner的余额         → `balances[owner]`  
Store合约的余额     → `balances[Store地址]`  
你授权给Store的额度 → `allowances[你][Store地址]`

一句话：只要跟 USDT 有关，数据就在 USDT合约的 mapping 里，跟谁是EOA谁是合约无关。

## 目录结构

```text
erc20-shop-contract/
├── contracts/
│   ├── ProductStore.sol          # 核心合约：商品管理 + USDT 购买
│   └── test/
│       └── ERC20Mock.sol         # 本地测试用 MockUSDT（不部署到主网）
├── scripts/
│   └── deploy.ts                 # 部署脚本：读取 .env → 部署 ProductStore
├── test/                         # Hardhat 测试
├── artifacts/                    # 编译产物（含 ABI）
├── typechain-types/              # 自动生成的 TS 类型
├── hardhat.config.ts             # 网络配置（Sepolia + Etherscan）
├── .env                          # 私钥 / RPC / 合约地址（不提交 git）
└── package.json
```

## 技术架构

```text
┌─────────────────────────────────────────────────────┐
│                  erc20-shop-contract                 │
│                                                     │
│  ┌─────────────┐        ┌───────────────────────┐   │
│  │  Hardhat    │ 编译   │   ProductStore.sol     │   │
│  │  Framework  │──────▶ │                       │   │
│  └─────────────┘        │  继承: Ownable         │   │
│         │               │  依赖: IERC20 (USDT)   │   │
│         │ 部署           │                       │   │
│         ▼               │  函数:                 │   │
│  ┌─────────────┐        │  + addProduct()        │   │
│  │  Sepolia    │        │  + toggleProduct()     │   │
│  │  Testnet    │◀───────│  + buyProduct()        │   │
│  └─────────────┘        │  + getAllProducts()    │   │
│         │               │  + getUserPurchased()  │   │
│         │ verify         │                       │   │
│         ▼               │  存储:                 │   │
│  ┌─────────────┐        │  mapping products      │   │
│  │  Etherscan  │        │  mapping userPurchases │   │
│  │  (源码验证)  │        │  mapping hasPurchased  │   │
│  └─────────────┘        └───────────────────────┘   │
│                                                     │
│  支付流程:                                            │
│  用户 ──approve──▶ USDT合约                           │
│  用户 ──buyProduct──▶ ProductStore                   │
│                   ──transferFrom──▶ USDT合约         │
│                   ──USDT──▶ owner                    │
└─────────────────────────────────────────────────────┘
```

## 依赖

Solidity `^0.8.28`  
`@openzeppelin/contracts` (`Ownable`, `IERC20`, `ERC20`)  
`hardhat` + `hardhat-toolbox`  
`dotenv`（环境变量）

## 本地测试流程

```text
npm run test
    │
    ▼
npx hardhat test
    │
    ├── 1. 启动内存本地链（hardhat network）
    │
    ├── 2. 找到 test/ProductStore.test.ts 执行
    │
    ├── 3. beforeEach 每个用例前跑一次
    │       │
    │       ├── 部署 ERC20Mock → 拿到地址
    │       │     mockUSDT = await ERC20Mock.deploy("Mock USDT", "USDT", 6)
    │       │
    │       ├── 把 ERC20Mock 地址传给 ProductStore
    │       │     productStore = await ProductStore.deploy(mockUSDT.getAddress())
    │       │
    │       └── 给 buyer mint 100 USDT
    │
    └── 4. 逐个跑测试用例（it）
            每个用例结束 → 链上状态清空 → 下个用例重新 beforeEach
```

## 和 Sepolia 部署的唯一区别

```text
本地测试                        Sepolia 部署
─────────────────────────────────────────────
ERC20Mock 地址（自己部署的）      真实 USDT 地址（.env 里配的）
    ↓                               ↓
ProductStore.deploy(mockAddr)   ProductStore.deploy(usdtAddr)
```

合约代码完全一样  
只是传进去的地址不同

## 为什么要验证合约

不验证的状态就是你现在看到的，Etherscan 只能看到字节码（机器码），人看不懂：

```text
0x608060405234801561001057600080fd...
```

验证后，Etherscan 会把字节码和你的 Solidity 源码对比，确认一致后：

在 Contract 标签下直接显示可读的源码  
Read Contract / Write Contract 可以直接在网页上调用函数  
其他用户/审计方可以审查合约逻辑，增加信任度  
前端出问题时可以直接在 Etherscan 上调试

## Hardhat compile 在做什么

`hardhat compile` 不是部署，也不是测试。  
它的作用是把 `contracts/*.sol` 编译成 Hardhat 和 ethers 真正能使用的编译产物。

在这个项目里，执行：

```bash
npm run compile
```

本质上就是执行：

```bash
hardhat compile
```

编译之后，主要会生成这几个目录：

- `artifacts/`
- `typechain-types/`
- `cache/`

可以把流程理解成：

```text
contracts/*.sol
   │
   │ hardhat compile
   ▼
artifacts/
   ├─ ABI
   ├─ bytecode
   └─ 其他编译结果
   │
   ├──────────────► 测试真正执行时用它
   └──────────────► 部署真正执行时用它
   │
   ▼
typechain-types/
   └─ 根据 artifacts 自动生成的 TypeScript 类型
      │
      ├────────────► 给 test.ts 提供类型提示
      └────────────► 给 deploy.ts 提供类型提示
```

## artifacts 和 typechain-types 的关系

两者不是并列关系，而是前后关系：

```text
.sol
  ↓
artifacts
  ↓
typechain-types
```

也就是说：

- `artifacts/` 是 Solidity 编译后的核心产物
- `typechain-types/` 是根据 `artifacts/` 再生成出来的 TypeScript 类型层

一句话理解：

- `artifacts` = 给 Hardhat / ethers 真正执行测试和部署用的
- `typechain-types` = 给你写 TypeScript 时做类型提示和防止写错用的

## 测试和部署到底用的是谁

### 测试时

比如测试文件里有这种代码：

```ts
const ProductStore = await ethers.getContractFactory("ProductStore");
```

这里 Hardhat 真正依赖的是 `artifacts/`，因为它需要从里面读取：

- `abi`
- `bytecode`

然后才能把合约部署到本地 Hardhat 网络里跑测试。

测试文件里如果写了：

```ts
import { ProductStore } from "../typechain-types";
```

这个 `ProductStore` 类型来自 `typechain-types/`，作用只是：

- 提供 TS 类型提示
- 防止方法名写错
- 防止参数类型写错

所以测试“真正执行”靠的是 `artifacts/`，`typechain-types/` 主要是辅助开发。

### 部署时

部署脚本里如果写了：

```ts
const ProductStore = await ethers.getContractFactory("ProductStore");
const productStore = await ProductStore.deploy(usdtAddress);
```

这里真正上链部署也还是靠 `artifacts/` 里的：

- `abi`
- `bytecode`

你这个项目当前的 `scripts/deploy.ts` 没有显式导入 `typechain-types`，  
所以部署脚本几乎就是直接在用 `artifacts/`。

## 为什么我在 artifacts 里没看到 abi / bytecode / metadata 的单独文件

这是 Hardhat 的默认组织方式，不会拆成：

- `abi.json`
- `bytecode.json`
- `metadata.json`

这种单独文件。

它通常会放成下面这样：

```text
artifacts/
  contracts/
    ProductStore.sol/
      ProductStore.json
      ProductStore.dbg.json
  build-info/
    xxxxx.json
```

在这个项目里，单个合约最关键的产物文件是：

- `artifacts/contracts/ProductStore.sol/ProductStore.json`
- `artifacts/contracts/test/ERC20Mock.sol/ERC20Mock.json`

`ProductStore.json` 里面本身就包含：

- `abi`
- `bytecode`
- `deployedBytecode`

也就是说，你不是没生成这些内容，  
而是 Hardhat 把它们放进了同一个 JSON 文件里，而不是拆成多个独立文件。

可以把它想象成这样：

```json
{
  "_format": "hh-sol-artifact-1",
  "contractName": "ProductStore",
  "sourceName": "contracts/ProductStore.sol",
  "abi": [ ... ],
  "bytecode": "0x...",
  "deployedBytecode": "0x...",
  "linkReferences": {},
  "deployedLinkReferences": {}
}
```

## build-info 是干什么的

`artifacts/build-info/*.json` 里放的是更完整的编译档案，通常包含：

- solc 版本
- optimizer 配置
- 编译输入
- 编译输出
- 源码内容
- 更完整的 metadata

所以可以这样记：

- `artifacts/contracts/.../ProductStore.json` = 单个合约真正要用的编译产物
- `artifacts/build-info/*.json` = 整次编译的详细背景资料

## 实用判断

如果删掉 `typechain-types/`：

- TS 类型提示会变差
- 但测试和部署通常仍然能跑

如果删掉 `artifacts/`：

- `ethers.getContractFactory("ProductStore")` 找不到编译结果
- 测试和部署都没法正常执行

## 和 test / deploy 的关系

通常你直接运行：

```bash
npm run test
```

或者：

```bash
npm run deploy:sepolia
```

Hardhat 会先检查编译产物是不是最新的。  
如果没有编译过，或者合约源码发生了变化，它通常会先自动执行 compile，再继续测试或部署。

所以：

- `compile` 是准备编译产物
- `test` 是在本地网络里用编译产物跑测试
- `deploy:sepolia` 是拿编译产物把合约部署到 Sepolia
