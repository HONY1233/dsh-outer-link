package com.hony.dsh.mobile.core.model.pairing

import kotlinx.serialization.Serializable

/**
 * 一台已经配对过的电脑。凭据与设备密钥都只存在本机（Android Keystore 包裹），
 * 换设备就重新扫一次码。
 *
 * `urls` 是拨号顺序：第一个是上次成功的那条，其余是宿主给的兜底。M1 只用它做状态探测，
 * 后续会话流会在此基础上做线路健康度。
 */
@Serializable
data class PairedComputer(
    /** 电脑实例号，同时是列表里的唯一键；重新配同一台电脑会覆盖旧记录。 */
    val id: String = "",
    val name: String = "",
    val instanceId: String = "",
    /** 每设备凭据（T1），值等于配对回包里的 token / deviceCredential。 */
    val credential: String = "",
    val deviceId: String = "",
    /** 设备主密钥，base64url 43 字符；后续每条请求用它派生会话密钥与签名。 */
    val deviceKey: String = "",
    /** 设备密钥标识，16 位小写十六进制。 */
    val keyId: String = "",
    val urls: List<String> = emptyList(),
    val hostPlatform: String = "",
    val credentialExpiresAt: Long = 0L,
    val pairedAt: Long = 0L,
)

/** 本机保存的全部电脑与当前选中那台。 */
@Serializable
data class ComputerBook(
    val computers: List<PairedComputer> = emptyList(),
    val activeId: String = "",
) {
    val active: PairedComputer?
        get() = computers.firstOrNull { it.id == activeId }
}
