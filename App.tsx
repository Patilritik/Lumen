import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  AccessibilityActionEvent,
  Alert,
  DeviceEventEmitter,
  LayoutChangeEvent,
  Modal,
  NativeModules,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';

type RearTorchModule = {
  setTorch: (enabled: boolean, brightness: number) => Promise<void>;
  getTorchState: () => Promise<{ enabled: boolean }>;
  hasSystemBrightnessPermission: () => Promise<boolean>;
  getSystemScreenBrightness: () => Promise<number>;
  setSystemScreenBrightness: (brightness: number) => Promise<void>;
  openSystemBrightnessSettings: () => Promise<void>;
  hasScreenOverlayPermission: () => Promise<boolean>;
  openScreenOverlayPermissionSettings: () => Promise<void>;
  showScreenLightOverlay: (
    color: string,
    transparency: number,
  ) => Promise<void>;
  updateScreenLightOverlay: (
    color: string,
    transparency: number,
  ) => Promise<void>;
  hideScreenLightOverlay: () => Promise<void>;
};

const rearTorch = NativeModules.RearTorch as RearTorchModule | undefined;

const colors = [
  {
    name: 'Warm',
    temperature: '2700K',
    color: '#FFC477',
    glow: 'rgba(255, 196, 119, 0.22)',
  },
  {
    name: 'Soft white',
    temperature: '3500K',
    color: '#FFF0D5',
    glow: 'rgba(255, 240, 213, 0.2)',
  },
  {
    name: 'Amber',
    temperature: '2200K',
    color: '#FF9A55',
    glow: 'rgba(255, 154, 85, 0.2)',
  },
  {
    name: 'Rose',
    temperature: 'Pink',
    color: '#FF7E9E',
    glow: 'rgba(255, 126, 158, 0.2)',
  },
  {
    name: 'Blue',
    temperature: 'Cool',
    color: '#7CB9FF',
    glow: 'rgba(124, 185, 255, 0.2)',
  },
  {
    name: 'Red',
    temperature: 'Signal',
    color: '#FF453A',
    glow: 'rgba(255, 69, 58, 0.2)',
  },
  {
    name: 'Green',
    temperature: 'Signal',
    color: '#30D158',
    glow: 'rgba(48, 209, 88, 0.2)',
  },
  {
    name: 'Yellow',
    temperature: 'Signal',
    color: '#FFD60A',
    glow: 'rgba(255, 214, 10, 0.2)',
  },
  {
    name: 'Black',
    temperature: 'Dark',
    color: '#000000',
    glow: 'rgba(0, 0, 0, 0.2)',
  },
];

const FLASH_BLINK_INTERVAL_MS = 1000;
const MIN_SCREEN_TRANSPARENCY = 0;
const MAX_SCREEN_TRANSPARENCY = 100;

function App() {
  return (
    <SafeAreaProvider>
      <LampScreen />
    </SafeAreaProvider>
  );
}

function LampScreen() {
  const insets = useSafeAreaInsets();
  const [torchBrightness, setTorchBrightness] = useState(72);
  const lastNonZeroTorchBrightness = useRef(72);
  const [screenBrightness, setScreenBrightness] = useState(72);
  const [canChangeSystemBrightness, setCanChangeSystemBrightness] = useState(
    Platform.OS !== 'android',
  );
  const [selectedColor, setSelectedColor] = useState(0);
  const [isOn, setIsOn] = useState(false);
  const [isBlinking, setIsBlinking] = useState(false);
  const isBlinkingRef = useRef(isBlinking);
  isBlinkingRef.current = isBlinking;
  const [screenLightOn, setScreenLightOn] = useState(false);
  const [screenTransparency, setScreenTransparency] = useState(70);
  const [sliderWidth, setSliderWidth] = useState(0);
  const sliderTouchStart = useRef<{ x: number; y: number } | null>(null);
  const isSliderDragging = useRef(false);
  const torchBrightnessTimer = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const screenBrightnessTimer = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const overlayPermissionPending = useRef(false);
  const screenLightOptions = useRef({
    color: colors[selectedColor].color,
    transparency: screenTransparency,
  });
  screenLightOptions.current = {
    color: colors[selectedColor].color,
    transparency: screenTransparency,
  };
  const systemBrightnessEventVersion = useRef(0);
  const isTorchOnRef = useRef(isOn);
  isTorchOnRef.current = isOn;
  const activeColor = colors[selectedColor];

  const syncTorchState = (enabled: boolean) => {
    if (!enabled && torchBrightnessTimer.current) {
      clearTimeout(torchBrightnessTimer.current);
      torchBrightnessTimer.current = null;
    }
    isTorchOnRef.current = enabled;
    setIsOn(enabled);
  };

  const syncSystemBrightness = (brightness: number) => {
    setScreenBrightness(Math.round(Math.min(1, Math.max(0, brightness)) * 100));
  };

  const refreshSystemBrightness = useCallback(async () => {
    if (Platform.OS !== 'android' || !rearTorch) {
      return;
    }

    try {
      const eventVersion = systemBrightnessEventVersion.current;
      const hasPermission = await rearTorch.hasSystemBrightnessPermission();
      setCanChangeSystemBrightness(hasPermission);
      if (hasPermission) {
        const brightness = await rearTorch.getSystemScreenBrightness();
        if (eventVersion === systemBrightnessEventVersion.current) {
          syncSystemBrightness(brightness);
        }
      }
    } catch (error) {
      Alert.alert('Screen brightness unavailable', getErrorMessage(error));
    }
  }, []);

  const requestSystemBrightnessPermission = () => {
    Alert.alert(
      'Allow system brightness access',
      'To keep this slider in sync with your phone, allow LUMEN to modify system settings.',
      [
        { text: 'Not now', style: 'cancel' },
        {
          text: 'Open Settings',
          onPress: () => {
            rearTorch?.openSystemBrightnessSettings().catch(error => {
              Alert.alert(
                'Could not open settings',
                getErrorMessage(error),
              );
            });
          },
        },
      ],
    );
  };

  useEffect(() => {
    if (Platform.OS !== 'android' || !rearTorch) {
      return;
    }

    let active = true;
    let receivedTorchEvent = false;
    const torchStateSubscription = DeviceEventEmitter.addListener(
      'rearTorchStateChanged',
      (state: { enabled: boolean }) => {
        receivedTorchEvent = true;
        syncTorchState(state.enabled);
      },
    );
    const brightnessSubscription = DeviceEventEmitter.addListener(
      'systemScreenBrightnessChanged',
      (brightness: number) => {
        systemBrightnessEventVersion.current += 1;
        syncSystemBrightness(brightness);
      },
    );
    const overlayClosedSubscription = DeviceEventEmitter.addListener(
      'screenLightOverlayClosed',
      () => setScreenLightOn(false),
    );
    const overlayTransparencySubscription = DeviceEventEmitter.addListener(
      'screenLightOverlayTransparencyChanged',
      (transparency: number) => setScreenTransparency(transparency),
    );
    rearTorch.getTorchState().then(
      state => {
        if (active && !receivedTorchEvent) {
          syncTorchState(state.enabled);
        }
      },
      error => {
        if (active) {
          Alert.alert('Rear torch status unavailable', getErrorMessage(error));
        }
      },
    );

    refreshSystemBrightness();
    const appStateSubscription = AppState.addEventListener(
      'change',
      nextAppState => {
        if (nextAppState === 'active') {
          refreshSystemBrightness();
          if (overlayPermissionPending.current && rearTorch) {
            overlayPermissionPending.current = false;
            rearTorch
              .hasScreenOverlayPermission()
              .then(hasPermission => {
                if (!hasPermission) {
                  return;
                }
                const options = screenLightOptions.current;
                return rearTorch
                  .showScreenLightOverlay(
                    options.color,
                    options.transparency,
                  )
                  .then(() => setScreenLightOn(true));
              })
              .catch(error => {
                Alert.alert(
                  'Could not start reading light',
                  getErrorMessage(error),
                );
              });
          }
        } else if (isBlinkingRef.current) {
          setIsBlinking(false);
        }
      },
    );

    return () => {
      active = false;
      torchStateSubscription.remove();
      brightnessSubscription.remove();
      overlayClosedSubscription.remove();
      overlayTransparencySubscription.remove();
      appStateSubscription.remove();
      if (torchBrightnessTimer.current) {
        clearTimeout(torchBrightnessTimer.current);
      }
      if (screenBrightnessTimer.current) {
        clearTimeout(screenBrightnessTimer.current);
      }
      if (isTorchOnRef.current) {
        rearTorch.setTorch(false, 0).catch(error => {
          Alert.alert('Could not turn off rear flash', getErrorMessage(error));
        });
      }
    };
  }, [refreshSystemBrightness]);

  useEffect(() => {
    if (
      !screenLightOn ||
      Platform.OS !== 'android' ||
      !rearTorch
    ) {
      return;
    }

    rearTorch
      .updateScreenLightOverlay(activeColor.color, screenTransparency)
      .catch(error => {
        Alert.alert('Reading light unavailable', getErrorMessage(error));
        setScreenLightOn(false);
      });
  }, [activeColor.color, screenLightOn, screenTransparency]);

  useEffect(() => {
    if (!isBlinking || Platform.OS !== 'android' || !rearTorch) {
      return;
    }

    let active = true;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    const blink = async () => {
      const nextEnabled = !isTorchOnRef.current;
      try {
        await rearTorch.setTorch(
          nextEnabled,
          lastNonZeroTorchBrightness.current / 100,
        );
        if (!active) {
          if (nextEnabled) {
            await rearTorch.setTorch(false, 0);
          }
          return;
        }

        syncTorchState(nextEnabled);
        timeout = setTimeout(blink, FLASH_BLINK_INTERVAL_MS);
      } catch (error) {
        if (active) {
          setIsBlinking(false);
          Alert.alert('Could not blink rear flash', getErrorMessage(error));
        }
      }
    };

    blink();
    return () => {
      active = false;
      if (timeout) {
        clearTimeout(timeout);
      }
      if (isTorchOnRef.current) {
        rearTorch.setTorch(false, 0).catch(error => {
          Alert.alert('Could not turn off rear flash', getErrorMessage(error));
        });
      }
    };
  }, [isBlinking]);

  const updateScreenBrightness = (value: number) => {
    if (Platform.OS === 'android' && !canChangeSystemBrightness) {
      requestSystemBrightnessPermission();
      return;
    }

    const nextBrightness = Math.min(100, Math.max(0, value));
    setScreenBrightness(nextBrightness);
    if (Platform.OS !== 'android' || !rearTorch) {
      return;
    }

    if (screenBrightnessTimer.current) {
      clearTimeout(screenBrightnessTimer.current);
    }
    screenBrightnessTimer.current = setTimeout(() => {
      rearTorch?.setSystemScreenBrightness(nextBrightness / 100).catch(error => {
        Alert.alert('Screen brightness unavailable', getErrorMessage(error));
      });
    }, 100);
  };

  const updateScreenTransparency = (value: number) => {
    const nextTransparency = Math.min(
      MAX_SCREEN_TRANSPARENCY,
      Math.max(MIN_SCREEN_TRANSPARENCY, value),
    );
    setScreenTransparency(nextTransparency);
  };

  const toggleScreenLight = async () => {
    if (screenLightOn) {
      if (Platform.OS === 'android' && rearTorch) {
        try {
          await rearTorch.hideScreenLightOverlay();
        } catch (error) {
          Alert.alert('Could not close reading light', getErrorMessage(error));
          return;
        }
      }
      setScreenLightOn(false);
      return;
    }

    if (Platform.OS === 'android' && rearTorch) {
      try {
        const hasPermission = await rearTorch.hasScreenOverlayPermission();
        if (!hasPermission) {
          Alert.alert(
            'Allow display over other apps',
            'To light your book while it is open, allow LUMEN to display a colored overlay over other apps.',
            [
              { text: 'Not now', style: 'cancel' },
              {
                text: 'Open Settings',
                onPress: () => {
                  overlayPermissionPending.current = true;
                  rearTorch.openScreenOverlayPermissionSettings().catch(error => {
                    overlayPermissionPending.current = false;
                    Alert.alert(
                      'Could not open settings',
                      getErrorMessage(error),
                    );
                  });
                },
              },
            ],
          );
          return;
        }

        await rearTorch.showScreenLightOverlay(
          activeColor.color,
          screenTransparency,
        );
        setScreenLightOn(true);
        return;
      } catch (error) {
        Alert.alert('Could not start reading light', getErrorMessage(error));
        return;
      }
    }

    setScreenLightOn(true);
  };

  const updateTorchBrightness = (value: number) => {
    if (!isTorchOnRef.current) {
      return;
    }

    const nextBrightness = Math.min(100, Math.max(0, value));
    if (nextBrightness > 0) {
      lastNonZeroTorchBrightness.current = nextBrightness;
    }
    setTorchBrightness(nextBrightness);

    if (nextBrightness === 0) {
      if (torchBrightnessTimer.current) {
        clearTimeout(torchBrightnessTimer.current);
        torchBrightnessTimer.current = null;
      }
      if (isOn) {
        setIsOn(false);
        isTorchOnRef.current = false;
        if (Platform.OS === 'android' && rearTorch) {
          rearTorch.setTorch(false, 0).catch(error => {
            Alert.alert('Could not turn off rear flash', getErrorMessage(error));
          });
        }
      }
      return;
    }

    if (Platform.OS !== 'android' || !rearTorch || !isOn) {
      return;
    }

    if (torchBrightnessTimer.current) {
      clearTimeout(torchBrightnessTimer.current);
    }
    torchBrightnessTimer.current = setTimeout(() => {
      torchBrightnessTimer.current = null;
      if (isTorchOnRef.current) {
        rearTorch.setTorch(true, nextBrightness / 100).catch(error => {
          setIsOn(false);
          isTorchOnRef.current = false;
          Alert.alert('Rear flash unavailable', getErrorMessage(error));
        });
      }
    }, 100);
  };

  const toggleTorch = async () => {
    if (isBlinking) {
      setIsBlinking(false);
      return;
    }

    if (Platform.OS !== 'android' || !rearTorch) {
      Alert.alert(
        'Rear flash unavailable',
        'Hardware torch control is currently supported on Android.',
      );
      return;
    }

    const nextIsOn = !isOn;
    const brightnessToUse =
      nextIsOn && torchBrightness === 0
        ? lastNonZeroTorchBrightness.current
        : torchBrightness;
    if (!nextIsOn && torchBrightnessTimer.current) {
      clearTimeout(torchBrightnessTimer.current);
      torchBrightnessTimer.current = null;
    }

    try {
      if (nextIsOn) {
        const permission = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.CAMERA,
        );
        if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
          Alert.alert(
            'Camera permission needed',
            'Allow camera access to use the rear flash.',
          );
          return;
        }
      }
      await rearTorch.setTorch(nextIsOn, brightnessToUse / 100);
      if (nextIsOn && torchBrightness === 0) {
        setTorchBrightness(brightnessToUse);
      }
      setIsOn(nextIsOn);
      isTorchOnRef.current = nextIsOn;
    } catch (error) {
      Alert.alert('Could not control rear flash', getErrorMessage(error));
    }
  };

  const toggleTorchBlinking = async () => {
    if (isBlinking) {
      setIsBlinking(false);
      return;
    }

    if (Platform.OS !== 'android' || !rearTorch) {
      Alert.alert(
        'Rear flash unavailable',
        'Blinking rear flash is currently supported on Android.',
      );
      return;
    }

    try {
      const permission = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.CAMERA,
      );
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
        Alert.alert(
          'Camera permission needed',
          'Allow camera access to blink the rear flash.',
        );
        return;
      }
      setIsBlinking(true);
    } catch (error) {
      Alert.alert('Could not start rear flash', getErrorMessage(error));
    }
  };

  const setTorchBrightnessFromPosition = (locationX: number) => {
    if (sliderWidth > 0) {
      updateTorchBrightness(
        Math.round(Math.min(1, Math.max(0, locationX / sliderWidth)) * 100),
      );
    }
  };

  const setScreenBrightnessFromPosition = (locationX: number) => {
    if (sliderWidth > 0) {
      updateScreenBrightness(
        Math.round(Math.min(1, Math.max(0, locationX / sliderWidth)) * 100),
      );
    }
  };

  const setScreenTransparencyFromPosition = (locationX: number) => {
    if (sliderWidth > 0) {
      updateScreenTransparency(
        Math.round(
          MIN_SCREEN_TRANSPARENCY +
            Math.min(1, Math.max(0, locationX / sliderWidth)) *
              (MAX_SCREEN_TRANSPARENCY - MIN_SCREEN_TRANSPARENCY),
        ),
      );
    }
  };

  const handleSliderLayout = (event: LayoutChangeEvent) => {
    setSliderWidth(event.nativeEvent.layout.width);
  };

  const shouldClaimSliderDrag = (pageX: number, pageY: number) => {
    const start = sliderTouchStart.current;
    if (!start) {
      return false;
    }

    const deltaX = Math.abs(pageX - start.x);
    const deltaY = Math.abs(pageY - start.y);
    return deltaX > 6 && deltaX > deltaY;
  };

  const finishSliderTouch = (
    pageX: number,
    pageY: number,
    locationX: number,
    setValueFromPosition: (x: number) => void,
  ) => {
    const start = sliderTouchStart.current;
    if (
      start &&
      !isSliderDragging.current &&
      Math.abs(pageX - start.x) <= 6 &&
      Math.abs(pageY - start.y) <= 6
    ) {
      setValueFromPosition(locationX);
    }

    sliderTouchStart.current = null;
    isSliderDragging.current = false;
  };

  const handleTorchBrightnessAccessibilityAction = (
    event: AccessibilityActionEvent,
  ) => {
    updateTorchBrightness(
      torchBrightness + (event.nativeEvent.actionName === 'increment' ? 5 : -5),
    );
  };

  const handleScreenBrightnessAccessibilityAction = (
    event: AccessibilityActionEvent,
  ) => {
    updateScreenBrightness(
      screenBrightness +
        (event.nativeEvent.actionName === 'increment' ? 5 : -5),
    );
  };

  const handleScreenTransparencyAccessibilityAction = (
    event: AccessibilityActionEvent,
  ) => {
    updateScreenTransparency(
      screenTransparency +
        (event.nativeEvent.actionName === 'increment' ? 5 : -5),
    );
  };

  const brightnessOpacity = isOn ? 0.15 + torchBrightness / 130 : 0.04;

  return (
    <>
      <StatusBar
        barStyle={
          screenLightOn && Platform.OS !== 'android'
            ? 'dark-content'
            : 'light-content'
        }
        hidden={screenLightOn && Platform.OS !== 'android'}
      />
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top, 16),
            paddingBottom: Math.max(insets.bottom, 24),
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View style={styles.brandMark}>
            <Text style={styles.brandGlyph}>✳</Text>
          </View>
          <View style={styles.brandCopy}>
            <Text style={styles.brandName}>LUMEN</Text>
            <Text style={styles.brandCaption}>LIGHT STUDIO</Text>
          </View>
          <View style={styles.connectedPill}>
            <View style={styles.connectedDot} />
            <Text style={styles.connectedText}>CONNECTED TO RITIK PATIL</Text>
          </View>
        </View>

        <View style={styles.heading}>
          <Text style={styles.eyebrow}>YOUR SPACE, YOUR LIGHT</Text>
          <Text style={styles.title}>Set the mood.</Text>
          <Text style={styles.subtitle}>
            A little light can change everything.
          </Text>
        </View>

        <View style={styles.preview}>
          <View
            style={[
              styles.ambientGlow,
              styles.previewGlow,
              { opacity: brightnessOpacity },
            ]}
          />
          <View style={styles.previewTopline}>
            <View>
              <Text style={styles.deviceLabel}>REAR TORCH</Text>
              <Text style={styles.deviceName}>Phone flash</Text>
            </View>
            <View style={styles.liveBadge}>
              <View
                style={[
                  styles.liveDot,
                  { backgroundColor: isOn ? '#A8D9B3' : '#606571' },
                ]}
              />
              <Text style={styles.liveText}>{isOn ? 'ON' : 'OFF'}</Text>
            </View>
          </View>

          <View style={styles.lampStage}>
            <View
              style={[
                styles.lightHalo,
                styles.previewGlow,
                {
                  opacity: isOn ? brightnessOpacity + 0.1 : 0.04,
                },
              ]}
            />
            <View
              style={[
                styles.bulb,
                {
                  backgroundColor: isOn ? '#FFF0D5' : '#30343E',
                  shadowColor: '#FFF0D5',
                  shadowOpacity: isOn ? torchBrightness / 150 : 0,
                },
              ]}
            />
            <View style={styles.lampShade} />
            <View style={styles.lampStem} />
            <View style={styles.lampBase} />
            <View
              style={[
                styles.lightBeam,
                styles.previewGlow,
                {
                  opacity: isOn ? brightnessOpacity : 0.02,
                },
              ]}
            />
          </View>

          <View style={styles.previewFooter}>
            <View style={styles.roomLabel}>
              <Text style={styles.roomIcon}>⌂</Text>
              <Text style={styles.roomText}>Bedroom</Text>
            </View>
            <Text style={styles.wattage}>Built-in flash · white</Text>
          </View>
        </View>

        <View style={styles.controls}>
          <View style={styles.sectionHeading}>
            <View>
              <Text style={styles.sectionTitle}>Rear torch brightness</Text>
              <Text style={styles.sectionHint}>
                {isOn
                  ? 'Adjust flash intensity while the torch is on'
                  : 'Turn on the torch to adjust its brightness'}
              </Text>
            </View>
            <Text style={styles.brightnessValue}>
              {torchBrightness}
              <Text style={styles.percent}>%</Text>
            </Text>
          </View>

          <View
            style={[
              styles.sliderTouchArea,
              (!isOn || isBlinking) && styles.disabledSlider,
            ]}
            pointerEvents={isOn && !isBlinking ? 'auto' : 'none'}
            onLayout={handleSliderLayout}
            onTouchStart={event => {
              sliderTouchStart.current = {
                x: event.nativeEvent.pageX,
                y: event.nativeEvent.pageY,
              };
              isSliderDragging.current = false;
            }}
            onMoveShouldSetResponder={event =>
              shouldClaimSliderDrag(
                event.nativeEvent.pageX,
                event.nativeEvent.pageY,
              )
            }
            onResponderGrant={event => {
              isSliderDragging.current = true;
              setTorchBrightnessFromPosition(event.nativeEvent.locationX);
            }}
            onResponderMove={event =>
              setTorchBrightnessFromPosition(event.nativeEvent.locationX)
            }
            onTouchEnd={event =>
              finishSliderTouch(
                event.nativeEvent.pageX,
                event.nativeEvent.pageY,
                event.nativeEvent.locationX,
                setTorchBrightnessFromPosition,
              )
            }
            onResponderTerminate={() => {
              sliderTouchStart.current = null;
              isSliderDragging.current = false;
            }}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel="Rear torch brightness"
            accessibilityState={{ disabled: !isOn || isBlinking }}
            accessibilityValue={{ min: 0, max: 100, now: torchBrightness }}
            accessibilityActions={[
              { name: 'increment' },
              { name: 'decrement' },
            ]}
            onAccessibilityAction={handleTorchBrightnessAccessibilityAction}
          >
            <View style={styles.sliderTrack} pointerEvents="none">
              <View
                style={[
                  styles.sliderFill,
                  {
                    width: `${torchBrightness}%`,
                    backgroundColor: activeColor.color,
                  },
                ]}
              />
              <View
                style={[
                  styles.sliderThumb,
                  {
                    left: `${torchBrightness}%`,
                    borderColor: activeColor.color,
                  },
                ]}
              />
            </View>
          </View>
          <View style={styles.sliderLabels}>
            <Text style={styles.sliderLabel}>DIM</Text>
            <Text style={styles.sliderLabel}>BRIGHT</Text>
          </View>

          <View style={styles.screenBrightnessSection}>
            <View style={styles.sectionHeading}>
              <View>
                <Text style={styles.sectionTitle}>Screen brightness</Text>
                <Text style={styles.sectionHint}>
                  {Platform.OS === 'android' && !canChangeSystemBrightness
                    ? 'Grant access to sync with phone brightness'
                    : 'Synced with your phone brightness'}
                </Text>
              </View>
              <Text style={styles.brightnessValue}>
                  {Platform.OS === 'android' && !canChangeSystemBrightness
                    ? '--'
                    : screenBrightness}
                <Text style={styles.percent}>%</Text>
              </Text>
            </View>

            {Platform.OS === 'android' && !canChangeSystemBrightness && (
                <Pressable
                  style={styles.brightnessPermissionButton}
                  onPress={requestSystemBrightnessPermission}
                  accessibilityRole="button"
                  accessibilityLabel="Allow system brightness synchronization"
                >
                  <Text style={styles.brightnessPermissionText}>
                    Allow system brightness sync
                  </Text>
                </Pressable>
            )}

            <View
                style={[
                  styles.sliderTouchArea,
                  Platform.OS === 'android' &&
                    !canChangeSystemBrightness &&
                    styles.disabledSlider,
                ]}
                pointerEvents={
                  Platform.OS !== 'android' || canChangeSystemBrightness
                    ? 'auto'
                    : 'none'
                }
              onLayout={handleSliderLayout}
              onTouchStart={event => {
                sliderTouchStart.current = {
                  x: event.nativeEvent.pageX,
                  y: event.nativeEvent.pageY,
                };
                isSliderDragging.current = false;
              }}
              onMoveShouldSetResponder={event =>
                shouldClaimSliderDrag(
                  event.nativeEvent.pageX,
                  event.nativeEvent.pageY,
                )
              }
              onResponderGrant={event => {
                isSliderDragging.current = true;
                setScreenBrightnessFromPosition(event.nativeEvent.locationX);
              }}
              onResponderMove={event =>
                setScreenBrightnessFromPosition(event.nativeEvent.locationX)
              }
              onTouchEnd={event =>
                finishSliderTouch(
                  event.nativeEvent.pageX,
                  event.nativeEvent.pageY,
                  event.nativeEvent.locationX,
                  setScreenBrightnessFromPosition,
                )
              }
              onResponderTerminate={() => {
                sliderTouchStart.current = null;
                isSliderDragging.current = false;
              }}
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel="Screen brightness"
              accessibilityState={{
                disabled:
                  Platform.OS === 'android' && !canChangeSystemBrightness,
              }}
              accessibilityValue={{
                min: 0,
                max: 100,
                now: screenBrightness,
              }}
              accessibilityActions={[
                { name: 'increment' },
                { name: 'decrement' },
              ]}
              onAccessibilityAction={handleScreenBrightnessAccessibilityAction}
            >
              <View style={styles.sliderTrack} pointerEvents="none">
                <View
                  style={[
                    styles.sliderFill,
                    {
                      width: `${screenBrightness}%`,
                      backgroundColor: activeColor.color,
                    },
                  ]}
                />
                <View
                  style={[
                    styles.sliderThumb,
                    {
                      left: `${screenBrightness}%`,
                      borderColor: activeColor.color,
                    },
                  ]}
                />
              </View>
            </View>
            <View style={styles.sliderLabels}>
              <Text style={styles.sliderLabel}>DIM</Text>
              <Text style={styles.sliderLabel}>BRIGHT</Text>
            </View>
          </View>

          <View style={styles.divider} />

          <View style={styles.sectionHeading}>
            <View>
              <Text style={styles.sectionTitle}>Screen light color</Text>
              <Text style={styles.sectionHint}>
                Screen shows color; rear flash stays white
              </Text>
            </View>
            <Text style={styles.temperature}>{activeColor.temperature}</Text>
          </View>

          <View style={styles.colorOptions}>
            {colors.map((color, index) => {
              const selected = index === selectedColor;
              return (
                <Pressable
                  key={color.name}
                  onPress={() => setSelectedColor(index)}
                  style={styles.colorOption}
                  accessibilityRole="button"
                  accessibilityLabel={`${color.name} light color`}
                  accessibilityState={{ selected }}
                >
                  <View
                    style={[
                      styles.colorSwatchRing,
                      selected && styles.selectedSwatchRing,
                    ]}
                  >
                    <View
                      style={[
                        styles.colorSwatch,
                        { backgroundColor: color.color },
                      ]}
                    />
                  </View>
                  <Text
                    style={[
                      styles.colorName,
                      selected && styles.selectedColorName,
                    ]}
                  >
                    {color.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.screenBrightnessSection}>
            <View style={styles.sectionHeading}>
              <View>
                <Text style={styles.sectionTitle}>Overlay transparency</Text>
                <Text style={styles.sectionHint}>
                  Adjust the tint over your book
                </Text>
              </View>
              <Text style={styles.brightnessValue}>
                {screenTransparency}
                <Text style={styles.percent}>%</Text>
              </Text>
            </View>

            <View
              style={styles.sliderTouchArea}
              onLayout={handleSliderLayout}
              onTouchStart={event => {
                sliderTouchStart.current = {
                  x: event.nativeEvent.pageX,
                  y: event.nativeEvent.pageY,
                };
                isSliderDragging.current = false;
              }}
              onMoveShouldSetResponder={event =>
                shouldClaimSliderDrag(
                  event.nativeEvent.pageX,
                  event.nativeEvent.pageY,
                )
              }
              onResponderGrant={event => {
                isSliderDragging.current = true;
                setScreenTransparencyFromPosition(event.nativeEvent.locationX);
              }}
              onResponderMove={event =>
                setScreenTransparencyFromPosition(event.nativeEvent.locationX)
              }
              onTouchEnd={event =>
                finishSliderTouch(
                  event.nativeEvent.pageX,
                  event.nativeEvent.pageY,
                  event.nativeEvent.locationX,
                  setScreenTransparencyFromPosition,
                )
              }
              onResponderTerminate={() => {
                sliderTouchStart.current = null;
                isSliderDragging.current = false;
              }}
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel="Reading light overlay transparency"
              accessibilityValue={{
                min: MIN_SCREEN_TRANSPARENCY,
                max: MAX_SCREEN_TRANSPARENCY,
                now: screenTransparency,
              }}
              accessibilityActions={[
                { name: 'increment' },
                { name: 'decrement' },
              ]}
              onAccessibilityAction={handleScreenTransparencyAccessibilityAction}
            >
              <View style={styles.sliderTrack} pointerEvents="none">
                <View
                  style={[
                    styles.sliderFill,
                    {
                      width: `${((screenTransparency - MIN_SCREEN_TRANSPARENCY) / (MAX_SCREEN_TRANSPARENCY - MIN_SCREEN_TRANSPARENCY)) * 100}%`,
                      backgroundColor: activeColor.color,
                    },
                  ]}
                />
                <View
                  style={[
                    styles.sliderThumb,
                    {
                      left: `${((screenTransparency - MIN_SCREEN_TRANSPARENCY) / (MAX_SCREEN_TRANSPARENCY - MIN_SCREEN_TRANSPARENCY)) * 100}%`,
                      borderColor: activeColor.color,
                    },
                  ]}
                />
              </View>
            </View>
            <View style={styles.sliderLabels}>
              <Text style={styles.sliderLabel}>MORE TINT</Text>
              <Text style={styles.sliderLabel}>MORE CLEAR</Text>
            </View>
          </View>

          <Pressable
            onPress={toggleTorch}
            style={[styles.powerButton, isOn && styles.powerButtonOn]}
            accessibilityRole="switch"
            accessibilityLabel={isBlinking ? 'Stop blinking torch' : 'Lamp power'}
            accessibilityState={{ checked: isBlinking || isOn }}
          >
            <View
              style={[styles.powerIconWrap, isOn && styles.powerIconWrapOn]}
            >
              <Text style={[styles.powerIcon, isOn && styles.powerIconOn]}>
                ⏻
              </Text>
            </View>
            <View style={styles.powerCopy}>
              <Text style={styles.powerTitle}>
                {isBlinking
                  ? 'Rear torch is blinking'
                  : isOn
                    ? 'Rear torch is on'
                    : 'Rear torch is off'}
              </Text>
              <Text style={styles.powerHint}>
                {isBlinking
                  ? 'Tap to stop blinking'
                  : isOn
                    ? 'Tap to turn off'
                    : 'Tap to turn on'}
              </Text>
            </View>
            <View style={[styles.toggle, (isOn || isBlinking) && styles.toggleOn]}>
              <View
                style={[
                  styles.toggleKnob,
                  (isOn || isBlinking) && styles.toggleKnobOn,
                ]}
              />
            </View>
          </Pressable>

          <Pressable
            onPress={toggleTorchBlinking}
            style={[styles.blinkButton, isBlinking && styles.blinkButtonOn]}
            accessibilityRole="switch"
            accessibilityLabel="Blink rear white flash"
            accessibilityState={{ checked: isBlinking }}
          >
            <Text style={styles.blinkButtonTitle}>
              {isBlinking ? 'Stop blinking' : 'Blink white flash'}
            </Text>
            <Text style={styles.blinkButtonHint}>
              Slow blink · stops when app leaves foreground
            </Text>
          </Pressable>

          <Pressable
            onPress={toggleScreenLight}
            style={styles.screenLightButton}
            accessibilityRole="button"
            accessibilityLabel={
              screenLightOn
                ? 'Close reading light overlay'
                : 'Use screen as a reading light over other apps'
            }
          >
            <Text style={styles.screenLightButtonTitle}>
              {screenLightOn ? 'Close reading light' : 'Use screen as a reading light'}
            </Text>
            <Text style={styles.screenLightButtonHint}>
              {Platform.OS === 'android'
                ? `${activeColor.name} overlay · ${screenTransparency}% transparent`
                : `${activeColor.name} preview · ${screenTransparency}% transparent`}
            </Text>
          </Pressable>
        </View>

        <Text style={styles.footerNote}>
          Use only when safely parked. Screen colors are not traffic signals.
        </Text>
      </ScrollView>

      <Modal
        visible={screenLightOn && Platform.OS !== 'android'}
        animationType="fade"
        onRequestClose={() => setScreenLightOn(false)}
        statusBarTranslucent
      >
        <View
          style={[
            styles.screenLight,
            {
              backgroundColor: colorWithTransparency(
                activeColor.color,
                screenTransparency,
              ),
            },
          ]}
        >
          <Text style={styles.screenLightLabel}>
            SCREEN LIGHT · {activeColor.name} · {screenTransparency}% transparent
          </Text>
          <Pressable
            style={styles.screenLightCancel}
            onPress={() => setScreenLightOn(false)}
            accessibilityRole="button"
            accessibilityLabel="Cancel and close screen light"
          >
            <Text style={styles.screenLightCancelText}>Cancel</Text>
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#0B0D12',
  },
  content: {
    paddingHorizontal: 22,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 34,
  },
  brandMark: {
    width: 38,
    height: 38,
    borderRadius: 13,
    backgroundColor: '#222129',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#39333A',
  },
  brandGlyph: {
    color: '#FFC477',
    fontSize: 21,
    lineHeight: 25,
  },
  brandCopy: {
    marginLeft: 10,
  },
  brandName: {
    color: '#F6F2ED',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 2.2,
  },
  brandCaption: {
    color: '#7D7E87',
    fontSize: 8,
    letterSpacing: 1.7,
    marginTop: 2,
  },
  connectedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 'auto',
    backgroundColor: '#161A1C',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#262D2B',
  },
  connectedDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#94CAA1',
    marginRight: 6,
  },
  connectedText: {
    color: '#A8C8AF',
    fontSize: 9,
    letterSpacing: 1,
    fontWeight: '600',
  },
  heading: {
    marginBottom: 22,
  },
  eyebrow: {
    color: '#B68C64',
    fontSize: 9,
    letterSpacing: 2,
    fontWeight: '600',
    marginBottom: 9,
  },
  title: {
    color: '#F6F2ED',
    fontSize: 34,
    lineHeight: 40,
    fontWeight: '300',
    letterSpacing: -1,
  },
  subtitle: {
    color: '#888991',
    fontSize: 13,
    marginTop: 6,
  },
  preview: {
    height: 285,
    overflow: 'hidden',
    borderRadius: 24,
    backgroundColor: '#17171B',
    borderColor: '#29272A',
    borderWidth: 1,
    padding: 18,
    marginBottom: 17,
  },
  ambientGlow: {
    position: 'absolute',
    width: 280,
    height: 230,
    borderRadius: 150,
    top: 26,
    alignSelf: 'center',
  },
  previewGlow: {
    backgroundColor: 'rgba(255, 240, 213, 0.2)',
  },
  previewTopline: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  deviceLabel: {
    color: '#85838A',
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 1.8,
  },
  deviceName: {
    color: '#E8E2DE',
    fontSize: 14,
    fontWeight: '500',
    marginTop: 5,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    backgroundColor: 'rgba(8, 10, 12, 0.5)',
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  liveDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    marginRight: 6,
  },
  liveText: {
    color: '#C8C5C3',
    fontSize: 8,
    letterSpacing: 1.2,
    fontWeight: '700',
  },
  lampStage: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 43,
    height: 190,
    alignItems: 'center',
  },
  lightHalo: {
    position: 'absolute',
    top: 12,
    width: 180,
    height: 140,
    borderRadius: 90,
  },
  bulb: {
    position: 'absolute',
    top: 40,
    width: 24,
    height: 17,
    borderRadius: 12,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 0 },
    elevation: 8,
  },
  lampShade: {
    position: 'absolute',
    top: 46,
    width: 112,
    height: 52,
    backgroundColor: '#BBB1A5',
    borderTopLeftRadius: 58,
    borderTopRightRadius: 58,
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 14,
    borderBottomWidth: 3,
    borderBottomColor: '#E7D7C2',
  },
  lampStem: {
    position: 'absolute',
    top: 97,
    width: 7,
    height: 51,
    borderRadius: 4,
    backgroundColor: '#79736D',
  },
  lampBase: {
    position: 'absolute',
    top: 142,
    width: 78,
    height: 10,
    borderRadius: 20,
    backgroundColor: '#ABA095',
  },
  lightBeam: {
    position: 'absolute',
    top: 97,
    width: 155,
    height: 54,
    borderBottomLeftRadius: 80,
    borderBottomRightRadius: 80,
  },
  previewFooter: {
    position: 'absolute',
    left: 18,
    right: 18,
    bottom: 17,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  roomLabel: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  roomIcon: {
    color: '#B6A69A',
    fontSize: 18,
    marginRight: 7,
  },
  roomText: {
    color: '#C2BDBA',
    fontSize: 11,
  },
  wattage: {
    color: '#86838A',
    fontSize: 10,
    letterSpacing: 0.4,
  },
  controls: {
    backgroundColor: '#14161C',
    borderColor: '#252831',
    borderWidth: 1,
    borderRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 19,
    paddingBottom: 16,
  },
  sectionHeading: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionTitle: {
    color: '#F0ECE8',
    fontSize: 15,
    fontWeight: '600',
  },
  sectionHint: {
    color: '#858791',
    fontSize: 11,
    marginTop: 4,
  },
  brightnessValue: {
    color: '#F5F0E9',
    fontSize: 22,
    fontWeight: '500',
  },
  brightnessPermissionButton: {
    alignSelf: 'flex-start',
    marginTop: 10,
    paddingVertical: 6,
  },
  brightnessPermissionText: {
    color: '#FFC477',
    fontSize: 11,
    fontWeight: '600',
  },
  percent: {
    color: '#A6A2A0',
    fontSize: 13,
  },
  sliderTouchArea: {
    height: 38,
    justifyContent: 'center',
    marginTop: 13,
  },
  disabledSlider: {
    opacity: 0.45,
  },
  sliderTrack: {
    height: 5,
    borderRadius: 4,
    backgroundColor: '#30323A',
  },
  sliderFill: {
    height: 5,
    borderRadius: 4,
  },
  sliderThumb: {
    position: 'absolute',
    top: -6,
    width: 17,
    height: 17,
    marginLeft: -8,
    borderRadius: 9,
    backgroundColor: '#F7F1E9',
    borderWidth: 3,
  },
  sliderLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 1,
  },
  screenBrightnessSection: {
    marginTop: 18,
  },
  sliderLabel: {
    color: '#686B74',
    fontSize: 8,
    letterSpacing: 1.4,
    fontWeight: '600',
  },
  divider: {
    height: 1,
    backgroundColor: '#272A32',
    marginVertical: 17,
  },
  temperature: {
    color: '#A9A3A0',
    fontSize: 11,
    letterSpacing: 0.5,
  },
  colorOptions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    marginTop: 17,
    marginBottom: 20,
  },
  colorOption: {
    alignItems: 'center',
    minWidth: 48,
    marginRight: 18,
    marginBottom: 10,
  },
  colorSwatchRing: {
    width: 38,
    height: 38,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'transparent',
    justifyContent: 'center',
    alignItems: 'center',
  },
  selectedSwatchRing: {
    borderColor: '#D5C2AE',
  },
  colorSwatch: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: '#24262B',
  },
  colorName: {
    color: '#858791',
    fontSize: 9,
    marginTop: 7,
  },
  selectedColorName: {
    color: '#E6DED6',
  },
  powerButton: {
    minHeight: 62,
    borderRadius: 16,
    backgroundColor: '#1B1D24',
    borderWidth: 1,
    borderColor: '#292C35',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  powerButtonOn: {
    backgroundColor: '#211F1D',
    borderColor: '#39322B',
  },
  blinkButton: {
    minHeight: 54,
    borderRadius: 15,
    backgroundColor: '#191B22',
    borderWidth: 1,
    borderColor: '#2A2D35',
    paddingHorizontal: 14,
    justifyContent: 'center',
    marginTop: 10,
  },
  blinkButtonOn: {
    borderColor: '#A87B53',
    backgroundColor: '#211F1D',
  },
  blinkButtonTitle: {
    color: '#E9E5E1',
    fontSize: 12,
    fontWeight: '600',
  },
  blinkButtonHint: {
    color: '#858791',
    fontSize: 10,
    marginTop: 4,
  },
  powerIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: '#292C34',
    alignItems: 'center',
    justifyContent: 'center',
  },
  powerIconWrapOn: {
    backgroundColor: '#3A3027',
  },
  powerIcon: {
    color: '#9B9DA4',
    fontSize: 21,
    lineHeight: 24,
  },
  powerIconOn: {
    color: '#FFC477',
  },
  powerCopy: {
    marginLeft: 11,
  },
  powerTitle: {
    color: '#E9E5E1',
    fontSize: 12,
    fontWeight: '600',
  },
  powerHint: {
    color: '#858791',
    fontSize: 10,
    marginTop: 3,
  },
  toggle: {
    width: 39,
    height: 23,
    marginLeft: 'auto',
    borderRadius: 13,
    backgroundColor: '#3A3C43',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  toggleOn: {
    backgroundColor: '#A87B53',
  },
  toggleKnob: {
    width: 17,
    height: 17,
    borderRadius: 9,
    backgroundColor: '#D6D4D1',
  },
  toggleKnobOn: {
    alignSelf: 'flex-end',
    backgroundColor: '#FFF8F0',
  },
  footerNote: {
    color: '#555761',
    fontSize: 10,
    letterSpacing: 0.8,
    textAlign: 'center',
    marginTop: 17,
  },
  screenLightButton: {
    marginTop: 10,
    minHeight: 58,
    borderRadius: 15,
    backgroundColor: '#191B22',
    borderWidth: 1,
    borderColor: '#2A2D35',
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  screenLightButtonTitle: {
    color: '#E9E5E1',
    fontSize: 12,
    fontWeight: '600',
  },
  screenLightButtonHint: {
    color: '#858791',
    fontSize: 10,
    marginTop: 4,
  },
  screenLight: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  screenLightLabel: {
    color: 'rgba(20, 20, 20, 0.55)',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 2,
  },
  screenLightCancel: {
    position: 'absolute',
    top: 24,
    right: 20,
    minWidth: 84,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(20, 20, 20, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  screenLightCancelText: {
    color: 'rgba(20, 20, 20, 0.85)',
    fontSize: 14,
    fontWeight: '700',
  },
});

function colorWithTransparency(color: string, transparency: number): string {
  const normalized = color.replace('#', '');
  const red = parseInt(normalized.slice(0, 2), 16);
  const green = parseInt(normalized.slice(2, 4), 16);
  const blue = parseInt(normalized.slice(4, 6), 16);
  const opacity = (100 - transparency) / 100;
  return `rgba(${red}, ${green}, ${blue}, ${opacity})`;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Please try again.';
}

export default App;
