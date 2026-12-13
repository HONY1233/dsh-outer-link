package dev.dsh.mobile.bridge

/** One file chosen through the system picker, already read into memory. */
class PickedAttachment(
    val name: String?,
    val mime: String?,
    val bytes: ByteArray,
)
