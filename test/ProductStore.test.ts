import { expect } from "chai";
// Chai 的 expect 断言风格更贴近自然语言，适合写可读性高的测试。
import { ethers } from "hardhat";
// 从 Hardhat 获取测试网络、合约工厂和 signer 工具。
import { ProductStore } from "../typechain-types";
// 导入 TypeChain 生成的类型，减少测试里对合约方法名的拼写错误。
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
// 给 signer 变量补上明确类型，提升 TS 推断和编辑器提示效果。
// 合约一旦部署到链上就不能修改
// 有 bug 只能重新部署（浪费 gas + 数据丢失）
// 测试是上链前最后一道防线

// 本地测试用的 Mock USDT（仅测试环境使用）
const MockUSDTABI = [
  // 这里列出最小可用 ABI，表示如果未来改成 attach 已部署合约时需要哪些方法。
  "function mint(address to, uint256 amount) external",
  "function approve(address spender, uint256 amount) external returns (bool)",
  "function balanceOf(address account) external view returns (uint256)",
  "function allowance(address owner, address spender) external view returns (uint256)",
  "function transfer(address to, uint256 amount) external returns (bool)",
  "function transferFrom(address from, address to, uint256 amount) external returns (bool)",
];

const MockUSDTBytecode =
  "0x608060405234801561001057600080fd5b50610a1b806100206000396000f3fe608060405234801561001057600080fd5b50600436106100885760003560e01c806340c10f191161005b57806340c10f191461011157806370a082311461012657806395d89b4114610149578063a9059cbb14610151578063dd62ed3e1461016457600080fd5b8063095ea7b31461008d57806318160ddd146100b057806323b872dd146100c2578063313ce567146100d5575b600080fd5b6100a061009b366004610893565b61019d565b60405190151581526020015b60405180910390f35b6002545b6040519081526020016100b7565b6100a06100d03660046108bd565b6101b4565b6040516006815260200160405180910390f35b61012461011f366004610893565b610246565b005b6100b4610134366004610904565b6001600160a01b031660009081526020819052604090205490565b610151610270565b005b6100a061015f366004610893565b6102fe565b6100b4610172366004610926565b6001600160a01b03918216600090815260016020908152604080832093909416825291909152205490565b60006101aa338484610314565b5060015b92915050565b6001600160a01b03831660009081526001602090815260408083203384529091528120548211156101e457600080fd5b6001600160a01b0384166000908152600160209081526040808320338452909152812080548492906102179084906109a0565b909155506102278484846103f4565b6001600160a01b038416600090815260208190526040902054610249846105d6565b50505050565b5050565b50919050565b6001600160a01b03821660009081526020819052604081208054839290610268908490610960565b90915550505050565b60408051808201909152600481526355534454";
// 当前测试实际没有直接用到 ABI/Bytecode，而是通过 getContractFactory 部署 ERC20Mock。
// 这里先保留你的定义不删除，避免影响你后续若想切换为手动构造 ContractFactory 的写法。

describe("ProductStore", function () {
  // 顶层测试套件对应主合约，按功能分组写子 describe 更容易维护。
  let productStore: ProductStore;
  // 保存部署后的商店合约实例，供每个测试用例复用。
  let mockUSDT: any;
  // 保存测试代币实例，当前类型先用 any，方便快速调用 mint/approve 等方法。
  let owner: HardhatEthersSigner;
  // owner 对应部署 ProductStore 的账户，也是商店收款人。
  let buyer: HardhatEthersSigner;
  // buyer 用来模拟普通买家执行 approve 和 buyProduct。

  // 1 USDT = 1_000_000 (6位精度)
  const ONE_USDT = 1_000_000n;
  // 用 bigint 表示链上金额，避免 JS number 精度问题。
  const PRODUCT_PRICE = 10n * ONE_USDT; // 10 USDT
  // 测试里统一复用商品价格，减少魔法数字散落各处。

  beforeEach(async function () {
    // 每个测试前重新部署合约，确保用例之间完全隔离、互不污染状态。
    [owner, buyer] = await ethers.getSigners();
    // 取前两个 signer 作为店主和买家，测试身份语义更清楚。

    // 部署一个简单的 ERC20 用于测试
    const ERC20Mock = await ethers.getContractFactory("ERC20Mock");
    // 通过编译产物拿到 Mock ERC20 的部署工厂。
    mockUSDT = await ERC20Mock.deploy("Mock USDT", "USDT", 6);
    // 部署 6 位精度测试币，使本地行为尽量贴近真实 USDT。
    await mockUSDT.waitForDeployment();
    // 等待代币部署完成，避免后面传地址时合约还没真正落链。

    // 部署 ProductStore
    const ProductStore = await ethers.getContractFactory("ProductStore");
    // 获取商店合约工厂，准备传入 mockUSDT 地址部署。
    productStore = await ProductStore.deploy(await mockUSDT.getAddress());
    // 把刚部署好的测试代币地址传给 ProductStore，形成完整依赖关系。
    await productStore.waitForDeployment();
    // 确保商店合约已部署完成后再开始测试业务逻辑。

    // 给 buyer mint 100 USDT
    await mockUSDT.mint(buyer.address, 100n * ONE_USDT);
    // 预先给 buyer 足够余额，方便后续重点测试购买逻辑而不是领币流程。
  });

  describe("addProduct", function () {
    // 覆盖商品新增的成功路径和常见失败路径。
    it("owner 可以添加商品", async function () {
      await productStore.addProduct("Nike Shoes", "https://example.com/nike.png", PRODUCT_PRICE);
      // owner 正常添加商品，验证基础上架流程。
      const product = await productStore.getProduct(1);
      // 读取刚创建的商品，确认链上存储写入正确。
      expect(product.name).to.equal("Nike Shoes");
      // 商品名必须和传入值一致，证明字符串字段保存正常。
      expect(product.price).to.equal(PRODUCT_PRICE);
      // 价格必须准确保存，否则支付金额会出错。
      expect(product.isActive).to.equal(true);
      // 新商品默认应为上架状态，这也是 addProduct 的预期业务行为。
    });

    it("非 owner 不能添加商品", async function () {
      await expect(
        productStore.connect(buyer).addProduct("Fake", "url", PRODUCT_PRICE)
      ).to.be.revertedWithCustomError(productStore, "OwnableUnauthorizedAccount");
      // 验证 onlyOwner 权限生效，防止任意用户伪造商品。
    });

    it("价格不能为 0", async function () {
      await expect(
        productStore.addProduct("Cheap", "url", 0)
      ).to.be.revertedWith("Price must be greater than 0");
      // 验证输入校验生效，避免免费商品破坏定价逻辑。
    });
  });

  describe("buyProduct", function () {
    // 购买流程涉及余额、授权、商品状态多个前置条件，所以单独分组。
    beforeEach(async function () {
      await productStore.addProduct("Nike Shoes", "https://example.com/nike.png", PRODUCT_PRICE);
      // 所有购买测试都先准备一个可购买商品，减少每个用例里的重复代码。
    });

    it("approve 后可以成功购买", async function () {
      // buyer approve
      await mockUSDT.connect(buyer).approve(await productStore.getAddress(), PRODUCT_PRICE);
      // 先授权商店合约代扣指定金额，这是 ERC20 transferFrom 的前提。

      // buyer 购买
      await productStore.connect(buyer).buyProduct(1);
      // 调用购买函数，触发余额检查、授权检查、转账和购买记录更新。

      // 验证购买记录
      expect(await productStore.hasPurchased(buyer.address, 1)).to.equal(true);
      // 快速校验 hasPurchased 标记是否被正确写入。

      // 验证 USDT 转账
      const ownerBalance = await mockUSDT.balanceOf(owner.address);
      // 查询 owner 余额，验证收款是否真的到达店主地址。
      expect(ownerBalance).to.equal(PRODUCT_PRICE);
      // 购买成功后 owner 应收到准确金额，证明 transferFrom 走通。
    });

    it("未 approve 不能购买", async function () {
      await expect(
        productStore.connect(buyer).buyProduct(1)
      ).to.be.revertedWith("Insufficient allowance");
      // 没授权时必须失败，否则代表合约绕过了 ERC20 的授权模型。
    });

    it("余额不足不能购买", async function () {
      // 用一个没有 USDT 的账户
      const [, , poorUser] = await ethers.getSigners();
      // 额外取第三个账户，模拟一个没有测试币的普通用户。
      await mockUSDT.connect(poorUser).approve(await productStore.getAddress(), PRODUCT_PRICE);
      // 即便完成授权，只要余额不足，也不应该允许购买成功。
      await expect(
        productStore.connect(poorUser).buyProduct(1)
      ).to.be.revertedWith("Insufficient USDT balance");
      // 验证余额检查优先拦截，提示也应准确反映失败原因。
    });

    it("下架商品不能购买", async function () {
      await productStore.toggleProduct(1);
      // 先把商品下架，构造不可购买状态。
      await mockUSDT.connect(buyer).approve(await productStore.getAddress(), PRODUCT_PRICE);
      // 即使余额和授权都满足，下架商品依然必须禁止购买。
      await expect(
        productStore.connect(buyer).buyProduct(1)
      ).to.be.revertedWith("Product is not active");
      // 验证商品状态检查生效，防止下架商品被绕过继续售卖。
    });
  });

  describe("getAllProducts", function () {
    // 覆盖列表查询能力，验证多商品情况下的顺序和内容。
    it("可以获取所有商品", async function () {
      await productStore.addProduct("Product A", "urlA", PRODUCT_PRICE);
      // 添加第一件商品，验证列表第一项。
      await productStore.addProduct("Product B", "urlB", 20n * ONE_USDT);
      // 添加第二件商品，验证多商品顺序和价格差异。

      const products = await productStore.getAllProducts();
      // 一次性读取所有商品，模拟前端商品列表页场景。
      expect(products.length).to.equal(2);
      // 返回数组长度应和已添加商品数量一致。
      expect(products[0].name).to.equal("Product A");
      // 第一项应对应第一个添加的商品，证明循环拷贝顺序正确。
      expect(products[1].name).to.equal("Product B");
      // 第二项应对应第二个商品，说明没有覆盖或错位。
    });
  });

  describe("getUserPurchasedProducts", function () {
    // 验证用户购买历史查询是否能返回完整商品详情。
    it("可以查询用户已购买商品", async function () {
      await productStore.addProduct("Product A", "urlA", PRODUCT_PRICE);
      // 先创建一个待购买商品。
      await mockUSDT.connect(buyer).approve(await productStore.getAddress(), PRODUCT_PRICE);
      // 提前授权，使购买流程满足 ERC20 条件。
      await productStore.connect(buyer).buyProduct(1);
      // 让 buyer 完成一次真实购买，写入购买记录。

      const purchased = await productStore.getUserPurchasedProducts(buyer.address);
      // 查询 buyer 的完整购买商品信息列表。
      expect(purchased.length).to.equal(1);
      // 当前只买过一次，所以返回长度应为 1。
      expect(purchased[0].name).to.equal("Product A");
      // 返回的商品详情应与真实购买商品一致，而不是空数据或错误映射。
    });
  });
});
