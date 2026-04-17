import { ethers } from "hardhat";
// 从 Hardhat 运行时环境拿到 ethers，方便部署合约和读取链上账户信息。
import * as dotenv from "dotenv";
// 读取本地 .env 配置，避免把敏感或环境相关参数硬编码进脚本。

dotenv.config();
// 立刻加载环境变量，确保 main() 内部可以读取到 USDT_ADDRESS。
// 1. 读取 .env 里的 USDT 地址
// 2. 部署 ProductStore 并传入 USDT 地址
// 3. 打印部署结果，复制到前端使用

async function main() {
  // 用单独的 main 函数包裹异步逻辑，便于统一错误处理。
  const usdtAddress = process.env.USDT_ADDRESS;
  // 从环境变量读取支付代币地址，不同网络只需要改配置而不用改代码。

  if (!usdtAddress) {
    // 没传地址时直接抛错，避免把空地址部署进合约导致后续无法购买。
    throw new Error("USDT_ADDRESS not set in .env");
  }

  console.log("Deploying ProductStore...");
  // 打印当前阶段，方便在终端确认脚本执行到哪里。
  console.log("Using USDT address:", usdtAddress);
  // 明确显示本次部署绑定的代币地址，避免环境切换时用错地址。

  const [deployer] = await ethers.getSigners();
  // 获取当前 Hardhat 配置里的第一个签名账户，作为部署者。
  console.log("Deployer address:", deployer.address);
  // 打印部署地址，方便确认是不是预期的钱包。

  const balance = await ethers.provider.getBalance(deployer.address);
  // 读取部署账户的 ETH 余额，确认 gas 够不够支付部署费用。
  console.log("Deployer ETH balance:", ethers.formatEther(balance), "ETH");
  // 用可读格式输出余额，避免直接看 wei 数值不直观。

  // 部署 ProductStore
  const ProductStore = await ethers.getContractFactory("ProductStore");
  // 获取合约工厂，相当于拿到编译产物加部署入口。
  const productStore = await ProductStore.deploy(usdtAddress);
  // 部署时把 USDT 地址传进构造函数，让合约绑定支付代币。
  await productStore.waitForDeployment();
  // 等待部署交易真正落链完成，再去读取最终地址。

  const contractAddress = await productStore.getAddress();
  // 获取新部署合约地址，后续前端或脚本都需要用到。
  console.log("\n✅ ProductStore deployed to:", contractAddress);
  console.log("\n--- 复制以下信息到前端项目 ---");
  console.log("USDT_ADDRESS =", usdtAddress);
  console.log("PRODUCT_STORE_ADDRESS =", contractAddress);
  // 把前端需要的两个核心地址都打印出来，减少手动查链上浏览器的步骤。
}

main().catch((error) => {
  // 捕获未处理异常，保证脚本失败时能打印具体原因而不是静默退出。
  console.error(error);
  // 输出错误堆栈，方便定位是配置问题还是链上交互问题。
  process.exitCode = 1;
  // 让 Node 进程以非 0 状态结束，CI 或脚本调用方才能识别失败。
});
