// SPDX-License-Identifier: MIT
// SPDX 声明源代码许可证，方便区块浏览器、编译器和开源工具识别授权方式。
pragma solidity ^0.8.28;
// 锁定 Solidity 主版本范围，避免因为编译器语义差异导致行为变化。
// Ownable  → 提供 owner 概念 + onlyOwner 修饰符
//            不用自己写权限控制，久经审计更安全

// IERC20   → 标准 ERC20 接口
//            通过接口调用 USDT 合约
//            不需要知道 USDT 合约的具体实现
//            只要它符合 ERC20 标准就能调用

import "@openzeppelin/contracts/access/Ownable.sol";
// 引入 OpenZeppelin 的权限控制基类，复用成熟实现而不是手写 owner 逻辑。
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

// 引入 ERC20 标准接口，方便对任意兼容 ERC20 的代币进行统一调用。

contract ProductStore is Ownable {
    // 继承 Ownable，让合约天然具备 owner 状态和 onlyOwner 权限检查能力。
    // USDT 合约实例
    IERC20 public usdtToken;
    // 保存支付代币的接口引用，后续 buyProduct 通过它查询余额、授权并转账。

    // 商品计数器
    uint256 public productCount;
    // 用自增 ID 管理商品，避免字符串 key 带来的额外复杂度和 gas 成本。

    // 商品结构体
    struct Product {
        uint256 id;
        // 记录商品 ID，方便前端和链上数据保持一致，也便于事件检索。
        string name;
        // 商品名称直接存字符串，读取简单直观，适合小型商品目录场景。
        string imageUrl;
        // 存图片地址而不是图片本体，避免把大体积资源放进链上导致 gas 过高。
        uint256 price; // 以 USDT 最小单位计价（6位精度）
        // 商品价格使用 ERC20 最小单位保存，避免浮点数问题并和代币精度保持一致。
        bool isActive;
        // 上下架状态单独存储，这样无需删除商品数据也能控制是否可购买。
        uint256 totalSold;
        // 记录销量，方便前端展示、统计分析和后续业务扩展。
    }
    // 商品列表
    mapping(uint256 => Product) public products;
    // 用户购买记录：用户地址 => 购买的商品ID列表 用数组保留购买顺序，方便前端直接展示用户购买历史列表。
    mapping(address => uint256[]) public userPurchases;
    // 用户是否购买过某商品：用户地址 => 商品ID => 是否购买
    mapping(address => mapping(uint256 => bool)) public hasPurchased;
    // 事件

    // 新增商品时发事件，方便前端监听和链上索引服务同步数据。
    event ProductAdded(uint256 indexed id, string name, uint256 price);
    // 商品状态变化时发事件，让外部系统能知道上下架结果。
    event ProductUpdated(uint256 indexed id, bool isActive);
    // 购买成功后发事件，便于订单记录、分析统计和前端实时更新。
    event ProductPurchased(
        address indexed buyer,
        uint256 indexed productId,
        uint256 price
    );

    constructor(address _usdtAddress) Ownable(msg.sender) {
        // 构造函数只在部署时执行一次，用来完成核心依赖的初始化。
        // 为什么构造函数要传 USDT 地址：
        // 合约部署时就绑定了 USDT 合约
        // 之后 buyProduct 里的 transferFrom 才知道找谁
        // Sepolia 用真实 USDT 地址
        // 本地测试用 MockUSDT 地址
        // 同一套合约代码，不同环境传不同地址

        usdtToken = IERC20(_usdtAddress);
        // 把传入地址包装成 IERC20 接口，这样后面可以直接调用标准 ERC20 方法。
    }

    // ==================== Owner 操作 ====================
    // 这一组函数只允许店主调用，用于维护商品目录和销售状态。

    // 添加商品（仅 owner）
    function addProduct(
        string memory _name,
        string memory _imageUrl,
        uint256 _price
    ) external onlyOwner {
        // external 表示主要给外部账户/合约调用，参数走 calldata 友好，适合公开接口。
        // onlyOwner 确保只有店主能上架商品，避免任意用户污染商品列表。
        require(bytes(_name).length > 0, "Product name cannot be empty");
        // 商品名不能为空，否则前端展示和业务语义都会失效。
        require(_price > 0, "Price must be greater than 0");
        // 价格必须大于 0，避免出现“免费购买”导致逻辑含义混乱。

        productCount++;
        // 先自增计数器再作为商品 ID 使用，保证 ID 从 1 开始且唯一递增。
        products[productCount] = Product({
            id: productCount,
            // 把当前计数器写入结构体，保证 mapping key 和结构体内 ID 一致。
            name: _name,
            // 保存传入商品名，供前端列表和详情页读取。
            imageUrl: _imageUrl,
            // 保存商品图片 URL，前端可直接渲染图片资源。
            price: _price,
            // 保存标准化后的代币价格，购买时直接使用。
            isActive: true,
            // 新商品默认上架，减少 owner 还要额外开启一次的操作成本。
            totalSold: 0
            // 新商品初始销量为 0，后续每次购买再递增。
        });

        emit ProductAdded(productCount, _name, _price);
        // 通知链下系统有新商品出现，减少必须轮询链上存储的需求。
    }

    // 上架/下架商品（仅 owner）
    function toggleProduct(uint256 _productId) external onlyOwner {
        // 通过切换布尔值实现上下架，逻辑简单，也避免重复写两个接口。
        require(
            _productId > 0 && _productId <= productCount,
            "Product not exist"
        );
        // 必须确保商品 ID 在已创建范围内，避免读写不存在的商品槽位。
        products[_productId].isActive = !products[_productId].isActive;
        // 直接取反当前状态，实现上架和下架共用一套逻辑。
        emit ProductUpdated(_productId, products[_productId].isActive);
        // 把切换后的最新状态广播出去，方便前端同步按钮状态。
    }

    // ==================== 用户操作 ====================
    // 这一组函数面向普通买家，负责完成支付和购买记录更新。

    // 购买商品
    function buyProduct(uint256 _productId) external {
        Product storage product = products[_productId];
        // 用 storage 引用商品，后续修改 totalSold 会直接写回链上存储，避免拷贝。

        require(
            _productId > 0 && _productId <= productCount,
            "Product not exist"
        );
        // 先校验商品存在，避免后续对默认空结构体执行逻辑判断。
        require(product.isActive, "Product is not active");
        // 只允许购买上架商品，确保业务状态和支付逻辑一致。

        uint256 price = product.price;
        // 把价格缓存到局部变量，语义更清晰，也避免重复读取存储。

        // 检查用户 USDT 余额
        require(
            usdtToken.balanceOf(msg.sender) >= price,
            "Insufficient USDT balance"
        );
        // 余额不足时提前回退，避免走到 transferFrom 才失败，提示也更明确。

        // 检查授权额度
        require(
            usdtToken.allowance(msg.sender, address(this)) >= price,
            "Insufficient allowance"
        );
        // ERC20 代扣前必须先授权，否则合约没有权限替用户转出代币。

        // 从用户划转 USDT 到 owner
        // 为什么这样设计？
        // 合约托管 → 需要额外写 withdraw() → 增加攻击面
        // 直接到 owner → 简单安全，减少合约持有资产的风险
        bool success = usdtToken.transferFrom(msg.sender, owner(), price);
        // 由合约调用 transferFrom，把 buyer 已授权的 USDT 直接打给店主地址。
        require(success, "USDT transfer failed");
        // 对标准 ERC20 返回值做校验，确保确实转账成功后再更新业务状态。

        // 更新购买记录
        product.totalSold++;
        // 销量 +1，保证链上统计数据和真实成交次数一致。
        userPurchases[msg.sender].push(_productId);
        // 把商品 ID 追加进用户购买历史，前端可按顺序展示购买记录。
        hasPurchased[msg.sender][_productId] = true;
        // 标记用户已买过此商品，方便做“已购买”按钮状态或权限判断。

        emit ProductPurchased(msg.sender, _productId, price);
        // 购买完成后广播事件，供订单系统、分析系统和前端监听。
    }

    // ==================== 查询操作 ====================
    // view 函数不修改状态，主要给前端读取商品和购买信息使用。

    // 获取所有商品
    function getAllProducts() external view returns (Product[] memory) {
        Product[] memory allProducts = new Product[](productCount);
        // 先按商品总数创建定长内存数组，准备把 mapping 中的数据拷贝出来。
        for (uint256 i = 1; i <= productCount; i++) {
            // 商品 ID 从 1 开始，所以循环边界也从 1 开始到 productCount 为止。
            allProducts[i - 1] = products[i];
            // 数组索引从 0 开始，因此需要用 i - 1 对齐。
        }
        return allProducts;
        // 返回完整商品列表，前端可一次性拿到全部商品进行渲染。
    }

    // 获取单个商品
    function getProduct(
        uint256 _productId
    ) external view returns (Product memory) {
        require(
            _productId > 0 && _productId <= productCount,
            "Product not exist"
        );
        // 单个查询也做存在性校验，避免前端误把空结构体当成真实商品。
        return products[_productId];
        // 直接返回指定 ID 的商品详情，适合详情页和精确查询场景。
    }

    // 获取用户购买记录（返回商品ID列表）
    function getUserPurchases(
        address _user
    ) external view returns (uint256[] memory) {
        return userPurchases[_user];
        // 返回商品 ID 列表更轻量，适合只需要做存在性或数量统计的场景。
    }

    // 获取用户购买的完整商品信息
    function getUserPurchasedProducts(
        address _user
    ) external view returns (Product[] memory) {
        uint256[] memory purchasedIds = userPurchases[_user];
        // 先拿到用户购买过的商品 ID 列表，作为后续组装详情数组的依据。
        Product[] memory purchasedProducts = new Product[](purchasedIds.length);
        // 根据购买数量创建同长度数组，确保返回结构紧凑且顺序一致。
        for (uint256 i = 0; i < purchasedIds.length; i++) {
            // 从 0 开始遍历购买列表，因为数组天然是 0-based 索引。
            purchasedProducts[i] = products[purchasedIds[i]];
            // 用商品 ID 回查完整商品信息，拼成前端更易用的结果。
        }
        return purchasedProducts;
        // 直接返回完整商品数组，前端无需再额外逐个请求商品详情。
    }
}
