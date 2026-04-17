import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";

dotenv.config();

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.28", // 指定 Solidity 编译器版本
    settings: {
      optimizer: {
        enabled: true,// 开启优化降低 gas
        runs: 200,
      },
    },
  },
  networks: {
    hardhat: {},// 本地测试网络（内置，无需配置）
    sepolia: {
      url: process.env.SEPOLIA_RPC_URL || "",// 连接 Sepolia 的节点
      accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],// 用私钥签名部署交易
    },
  },
  etherscan: {
    apiKey: process.env.ETHERSCAN_API_KEY || "",// Etherscan V2 统一使用单个 API Key，Sepolia 也共用这一个
  },
};

export default config;
