package com.torchapp

import android.content.Context
import android.content.Intent
import android.database.ContentObserver
import android.graphics.Color
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import kotlin.math.roundToInt

class RearTorchModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {

  private val cameraManager: CameraManager by lazy {
    context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
  }
  private val flashCameraId: String? by lazy { findFlashCameraId(cameraManager) }
  private val screenLightOverlay =
      ScreenLightOverlay(
          context,
          onTransparencyChanged = { transparency ->
            emitIntEvent("screenLightOverlayTransparencyChanged", transparency)
          },
          onClosed = { emitBooleanEvent("screenLightOverlayClosed", true) },
      )

  @Volatile private var torchEnabled = false
  private var torchCallbackRegistered = false
  private var brightnessObserverRegistered = false

  private val brightnessObserver =
      object : ContentObserver(Handler(Looper.getMainLooper())) {
        override fun onChange(selfChange: Boolean) {
          super.onChange(selfChange)
          emitSystemBrightness()
        }
      }

  private val torchCallback =
      object : CameraManager.TorchCallback() {
        override fun onTorchModeChanged(cameraId: String, enabled: Boolean) {
          if (cameraId != flashCameraId) return

          torchEnabled = enabled
          emitTorchState(enabled)
        }

        override fun onTorchModeUnavailable(cameraId: String) {
          if (cameraId != flashCameraId) return

          torchEnabled = false
          emitTorchState(false)
        }
      }

  override fun getName(): String = "RearTorch"

  override fun initialize() {
    super.initialize()
    if (flashCameraId != null) {
      cameraManager.registerTorchCallback(
          torchCallback,
          Handler(Looper.getMainLooper()),
      )
      torchCallbackRegistered = true
    }
    context.contentResolver.registerContentObserver(
        Settings.System.getUriFor(Settings.System.SCREEN_BRIGHTNESS),
        false,
        brightnessObserver,
    )
    brightnessObserverRegistered = true
  }

  override fun invalidate() {
    context.runOnUiQueueThread { screenLightOverlay.hide() }
    if (torchCallbackRegistered) {
      cameraManager.unregisterTorchCallback(torchCallback)
      torchCallbackRegistered = false
    }
    if (brightnessObserverRegistered) {
      context.contentResolver.unregisterContentObserver(brightnessObserver)
      brightnessObserverRegistered = false
    }
    super.invalidate()
  }

  @ReactMethod
  fun getTorchState(promise: Promise) {
    val state = Arguments.createMap()
    state.putBoolean("enabled", torchEnabled)
    promise.resolve(state)
  }

  @ReactMethod
  fun setTorch(enabled: Boolean, brightness: Double, promise: Promise) {
    try {
      val cameraId = flashCameraId
      if (cameraId == null) {
        promise.reject("NO_REAR_FLASH", "No rear camera flash is available on this device.")
        return
      }

      if (!enabled) {
        cameraManager.setTorchMode(cameraId, false)
        promise.resolve(null)
        return
      }

      val characteristics = cameraManager.getCameraCharacteristics(cameraId)
      val maxStrength =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            characteristics.get(CameraCharacteristics.FLASH_INFO_STRENGTH_MAXIMUM_LEVEL) ?: 1
          } else {
            1
          }
      if (maxStrength > 1) {
        val strength =
            (1 + brightness.coerceIn(0.0, 1.0) * (maxStrength - 1))
                .roundToInt()
                .coerceIn(1, maxStrength)
        cameraManager.javaClass
            .getMethod(
                "turnOnTorchWithStrengthLevel",
                String::class.java,
                Int::class.javaPrimitiveType,
            )
            .invoke(cameraManager, cameraId, strength)
        promise.resolve(null)
        return
      }

      cameraManager.setTorchMode(cameraId, true)
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("TORCH_ERROR", "Could not control the rear flash.", error)
    }
  }

  @ReactMethod
  fun hasSystemBrightnessPermission(promise: Promise) {
    promise.resolve(Settings.System.canWrite(context))
  }

  @ReactMethod
  fun getSystemScreenBrightness(promise: Promise) {
    try {
      val brightness =
          Settings.System.getInt(
              context.contentResolver,
              Settings.System.SCREEN_BRIGHTNESS,
          )
      promise.resolve(brightness.coerceIn(0, 255) / 255.0)
    } catch (error: Exception) {
      promise.reject(
          "SCREEN_BRIGHTNESS_ERROR",
          "Could not read the phone's system brightness.",
          error,
      )
    }
  }

  @ReactMethod
  fun setSystemScreenBrightness(brightness: Double, promise: Promise) {
    if (!Settings.System.canWrite(context)) {
      promise.reject(
          "SYSTEM_BRIGHTNESS_PERMISSION_REQUIRED",
          "Allow LUMEN to modify system settings to sync screen brightness.",
      )
      return
    }

    try {
      val screenBrightness = (brightness.coerceIn(0.0, 1.0) * 255).roundToInt()
      val updated =
          Settings.System.putInt(
              context.contentResolver,
              Settings.System.SCREEN_BRIGHTNESS,
              screenBrightness,
          )
      if (!updated) {
        promise.reject(
            "SCREEN_BRIGHTNESS_ERROR",
            "The phone did not accept the system brightness change.",
        )
        return
      }
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject(
          "SCREEN_BRIGHTNESS_ERROR",
          "Could not change the phone's system brightness.",
          error,
      )
    }
  }

  @ReactMethod
  fun openSystemBrightnessSettings(promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    if (activity == null) {
      promise.reject(
          "NO_ACTIVITY",
          "System brightness settings cannot be opened while the app is inactive.",
      )
      return
    }

    try {
      val intent =
          Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS).apply {
            data = Uri.parse("package:${context.packageName}")
          }
      activity.startActivity(intent)
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject(
          "SYSTEM_BRIGHTNESS_SETTINGS_ERROR",
          "Could not open system brightness permission settings.",
          error,
      )
    }
  }

  @ReactMethod
  fun hasScreenOverlayPermission(promise: Promise) {
    promise.resolve(Settings.canDrawOverlays(context))
  }

  @ReactMethod
  fun openScreenOverlayPermissionSettings(promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    if (activity == null) {
      promise.reject(
          "NO_ACTIVITY",
          "Overlay permission settings cannot be opened while the app is inactive.",
      )
      return
    }

    try {
      val intent =
          Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION).apply {
            data = Uri.parse("package:${context.packageName}")
          }
      activity.startActivity(intent)
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject(
          "SCREEN_OVERLAY_SETTINGS_ERROR",
          "Could not open display-over-other-apps settings.",
          error,
      )
    }
  }

  @ReactMethod
  fun showScreenLightOverlay(color: String, transparency: Double, promise: Promise) {
    if (!Settings.canDrawOverlays(context)) {
      promise.reject(
          "SCREEN_OVERLAY_PERMISSION_REQUIRED",
          "Allow LUMEN to display a light over other apps.",
      )
      return
    }

    context.runOnUiQueueThread {
      try {
        screenLightOverlay.show(
            Color.parseColor(color),
            transparency.coerceIn(0.0, 100.0).roundToInt(),
        )
        promise.resolve(null)
      } catch (error: Exception) {
        promise.reject("SCREEN_OVERLAY_ERROR", "Could not show the reading light overlay.", error)
      }
    }
  }

  @ReactMethod
  fun updateScreenLightOverlay(color: String, transparency: Double, promise: Promise) {
    if (!Settings.canDrawOverlays(context)) {
      promise.reject(
          "SCREEN_OVERLAY_PERMISSION_REQUIRED",
          "Allow LUMEN to display a light over other apps.",
      )
      return
    }

    context.runOnUiQueueThread {
      try {
        screenLightOverlay.update(
            Color.parseColor(color),
            transparency.coerceIn(0.0, 100.0).roundToInt(),
        )
        promise.resolve(null)
      } catch (error: Exception) {
        promise.reject("SCREEN_OVERLAY_ERROR", "Could not update the reading light overlay.", error)
      }
    }
  }

  @ReactMethod
  fun hideScreenLightOverlay(promise: Promise) {
    context.runOnUiQueueThread {
      try {
        screenLightOverlay.hide()
        promise.resolve(null)
      } catch (error: Exception) {
        promise.reject("SCREEN_OVERLAY_ERROR", "Could not close the reading light overlay.", error)
      }
    }
  }

  @ReactMethod
  fun addListener(eventName: String) = Unit

  @ReactMethod
  fun removeListeners(count: Int) = Unit

  private fun emitTorchState(enabled: Boolean) {
    if (!context.hasActiveReactInstance()) return

    val state = Arguments.createMap()
    state.putBoolean("enabled", enabled)
    context
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit("rearTorchStateChanged", state)
  }

  private fun emitIntEvent(eventName: String, value: Int) {
    if (!context.hasActiveReactInstance()) return
    context
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit(eventName, value)
  }

  private fun emitBooleanEvent(eventName: String, value: Boolean) {
    if (!context.hasActiveReactInstance()) return
    context
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit(eventName, value)
  }

  private fun emitSystemBrightness() {
    if (!context.hasActiveReactInstance() || !Settings.System.canWrite(context)) return

    try {
      val brightness =
          Settings.System.getInt(
              context.contentResolver,
              Settings.System.SCREEN_BRIGHTNESS,
          )
      context
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit("systemScreenBrightnessChanged", brightness.coerceIn(0, 255) / 255.0)
    } catch (error: Exception) {
      android.util.Log.e("RearTorch", "Could not read changed system brightness.", error)
    }
  }

  private fun findFlashCameraId(cameraManager: CameraManager): String? {
    for (cameraId in cameraManager.cameraIdList) {
      val characteristics = cameraManager.getCameraCharacteristics(cameraId)
      val isRearCamera =
          characteristics.get(CameraCharacteristics.LENS_FACING) ==
              CameraCharacteristics.LENS_FACING_BACK
      val hasFlash = characteristics.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
      if (isRearCamera && hasFlash) {
        return cameraId
      }
    }
    return null
  }
}
