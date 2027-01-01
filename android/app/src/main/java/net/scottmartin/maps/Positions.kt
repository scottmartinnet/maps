package net.scottmartin.maps

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.location.LocationRequest
import android.os.Build
import android.os.Bundle
import android.os.Looper

/** The position of the device, once a second. Without Google's services, so it also works on a phone that has none. */
class Positions(private val context: Context, private val moved: (Location) -> Unit) {
    private val manager = context.getSystemService(LocationManager::class.java)
    private var on = false
    private val listener = object : LocationListener {
        override fun onLocationChanged(location: Location) = moved(location)
        // Older versions of Android fail without these.
        override fun onProviderEnabled(provider: String) {}
        override fun onProviderDisabled(provider: String) {}
        @Deprecated("Deprecated in Java") override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
    }

    val allowed get() = context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
        context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    @SuppressLint("MissingPermission")
    fun start() {
        if (on || !allowed) return
        // Android's own mix of satellites, networks and sensors, where there is one.
        val all = manager.allProviders
        val from = if (Build.VERSION.SDK_INT >= 31 && LocationManager.FUSED_PROVIDER in all) listOf(LocationManager.FUSED_PROVIDER)
            else listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER).filter { it in all }
        if (from.isEmpty()) return
        on = true
        // The last one, if it is recent, saves the wait for the first.
        from.mapNotNull(manager::getLastKnownLocation).maxByOrNull { it.time }?.takeIf { System.currentTimeMillis() - it.time < 30_000 }?.let(moved)
        // Positions from networks are too rough to mix in once the satellites are found, so they come less often.
        for (name in from) {
            val every = if (name == LocationManager.NETWORK_PROVIDER) 10_000L else 1000L
            // Without asking for the best, the mix leaves the satellites out.
            if (Build.VERSION.SDK_INT >= 31) manager.requestLocationUpdates(name, LocationRequest.Builder(every).setQuality(LocationRequest.QUALITY_HIGH_ACCURACY).build(), context.mainExecutor, listener)
            else manager.requestLocationUpdates(name, every, 0f, listener, Looper.getMainLooper())
        }
    }
    fun stop() { if (on) { on = false; manager.removeUpdates(listener) } }
}
