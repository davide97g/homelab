package it.davideghiotto.jarvistv

import okhttp3.Call
import okhttp3.Dns
import okhttp3.EventListener
import okhttp3.OkHttpClient
import okhttp3.Protocol
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy

/**
 * The router can answer the mini PC's name with an old lease next to the real address. Trying the
 * dead one first costs a whole connect timeout on every new connection, so the address that
 * answered last goes first from then on.
 */
object LiveAddress : EventListener(), Dns {
    @Volatile private var live: InetAddress? = null

    override fun lookup(hostname: String): List<InetAddress> =
        Dns.SYSTEM.lookup(hostname).sortedByDescending { it == live }

    override fun connectEnd(call: Call, inetSocketAddress: InetSocketAddress, proxy: Proxy, protocol: Protocol?) {
        live = inetSocketAddress.address
    }
}

fun OkHttpClient.Builder.liveAddress() = dns(LiveAddress).eventListener(LiveAddress)
