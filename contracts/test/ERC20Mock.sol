// SPDX-License-Identifier: MIT
// 测试合约同样声明许可证，保持项目文件头一致，也便于编译工具识别。
pragma solidity ^0.8.28;
// 与主合约保持相同编译器版本，避免测试环境与生产环境行为不一致。

// 仅用于本地测试，不会部署到 Sepolia
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
// 复用标准 ERC20 实现，测试重点放在商店逻辑而不是重新造轮子。

contract ERC20Mock is ERC20 {
    // 继承 OZ ERC20，获得余额、转账、授权、铸造底层能力。
    uint8 private _decimals;
    // 单独保存 decimals，方便构造时模拟 USDT 这类 6 位精度代币。

    constructor(string memory name, string memory symbol, uint8 decimals_) ERC20(name, symbol) {
        // 把代币名和符号传给父类初始化，符合 ERC20 元数据规范。
        _decimals = decimals_;
        // 把精度保存下来，后续 decimals() 会返回这个值。
    }

    function decimals() public view override returns (uint8) {
        // override 父类默认的 18 位精度，让测试代币能更像真实 USDT。
        return _decimals;
        // 返回部署时指定的精度，确保测试中的金额单位换算准确。
    }

    function mint(address to, uint256 amount) external {
        // 测试环境开放 mint，方便快速给账户发测试币，不需要真实水龙头。
        _mint(to, amount);
        // 直接调用父类内部铸造逻辑，把代币记到目标账户余额上。
    }
}
