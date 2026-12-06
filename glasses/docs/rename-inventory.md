# Android integration names

The phone app is **MoCHI Glasses**. The wearable app is **MoCHI Glasses HUD**. Both use the `org.mochiapps.glasses` namespace.

| Integration | Retained value | Reason |
| --- | --- | --- |
| Application IDs | `org.mochiapps.glasses.phone` and `org.mochiapps.glasses.wearable` | Installed apps update in place only with the same ID. A new ID would also drop saved API keys (bound to the Android Keystore), the glasses pairing and every saved conversation. |
| Media folders | `MoCHI-Glasses` under Movies, Pictures and Music | Recordings and screenshots already saved there stay together. |
| Log tags | `MoCHI-Glasses…` | The test and demo scripts read the logs by these tags. |
| SIGCHI redirect | `/chi4u/sigchi` in the phone manifest and `ConferenceSync.kt` | Sign-in depends on the registered path. To change it, update the registration with SIGCHI and both client checks together. |
| SIGCHI client signature | `app: CHI4U` in `ConferenceSync.kt` | Keep the registered client identity until SIGCHI confirms a replacement. |
