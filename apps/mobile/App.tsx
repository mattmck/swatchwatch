import { StatusBar } from "expo-status-bar";
import { StyleSheet, Text, View } from "react-native";
import {
  SwatchWatchMobileGraphicSet,
  SwatchWatchMobileWordmark,
} from "./src/components/brand/swatchwatch-brand";

export default function App() {
  return (
    <View style={styles.container}>
      <SwatchWatchMobileWordmark />
      <SwatchWatchMobileGraphicSet />
      <Text style={styles.subtitle}>
        Brand graphics are ready for shared web + mobile usage.
      </Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
    gap: 20,
    paddingHorizontal: 24,
  },
  subtitle: {
    textAlign: "center",
    color: "#553586",
    fontSize: 15,
  },
});
