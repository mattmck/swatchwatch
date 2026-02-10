import { Text, View, StyleSheet } from "react-native";
import Svg, { Circle, Line, Path, Rect } from "react-native-svg";
import {
  swatchWatchBrandPalette,
  swatchWatchIconSpecs,
  type BrandShape,
  type SwatchWatchIconName,
} from "swatchwatch-shared";

interface SwatchWatchMobileIconProps {
  name?: SwatchWatchIconName;
  size?: number;
}

interface SwatchWatchMobileWordmarkProps {
  icon?: SwatchWatchIconName;
  iconSize?: number;
}

function shapeCommonProps(shape: BrandShape) {
  return {
    fill: shape.fill,
    stroke: shape.stroke,
    strokeWidth: shape.strokeWidth,
    strokeLinecap: shape.strokeLinecap,
    strokeLinejoin: shape.strokeLinejoin,
    opacity: shape.opacity,
    transform: shape.transform,
  };
}

function renderShape(shape: BrandShape, key: string) {
  if (shape.kind === "rect") {
    return (
      <Rect
        key={key}
        x={shape.x}
        y={shape.y}
        width={shape.width}
        height={shape.height}
        rx={shape.rx}
        {...shapeCommonProps(shape)}
      />
    );
  }

  if (shape.kind === "circle") {
    return (
      <Circle
        key={key}
        cx={shape.cx}
        cy={shape.cy}
        r={shape.r}
        {...shapeCommonProps(shape)}
      />
    );
  }

  if (shape.kind === "line") {
    return (
      <Line
        key={key}
        x1={shape.x1}
        y1={shape.y1}
        x2={shape.x2}
        y2={shape.y2}
        {...shapeCommonProps(shape)}
      />
    );
  }

  return <Path key={key} d={shape.d} {...shapeCommonProps(shape)} />;
}

export function SwatchWatchMobileIcon({
  name = "monogram",
  size = 40,
}: SwatchWatchMobileIconProps) {
  const spec = swatchWatchIconSpecs[name];

  return (
    <Svg width={size} height={size} viewBox={spec.viewBox}>
      {spec.shapes.map((shape, index) => renderShape(shape, `${name}-${index}`))}
    </Svg>
  );
}

export function SwatchWatchMobileWordmark({
  icon = "monogram",
  iconSize = 36,
}: SwatchWatchMobileWordmarkProps) {
  return (
    <View style={styles.wordmark}>
      <SwatchWatchMobileIcon name={icon} size={iconSize} />
      <View style={styles.wordmarkTextRow}>
        <Text style={styles.wordmarkText}>
          <Text style={{ color: swatchWatchBrandPalette.pink }}>S</Text>
          watch
        </Text>
        <View style={styles.wPaintWrap}>
          <Text style={styles.wPaint}>W</Text>
          <View style={styles.wTail} />
        </View>
        <Text style={styles.wordmarkText}>atch</Text>
      </View>
    </View>
  );
}

export function SwatchWatchMobileGraphicSet() {
  return (
    <View style={styles.graphicSet}>
      <SwatchWatchMobileIcon name="app" size={64} />
      <SwatchWatchMobileIcon name="monogram" size={52} />
      <SwatchWatchMobileIcon name="swatch" size={42} />
      <SwatchWatchMobileIcon name="brush" size={42} />
    </View>
  );
}

const styles = StyleSheet.create({
  wordmark: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  wordmarkText: {
    fontSize: 26,
    fontWeight: "700",
    color: swatchWatchBrandPalette.ink,
    letterSpacing: -0.2,
  },
  wordmarkTextRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 3,
  },
  wPaintWrap: {
    position: "relative",
    marginHorizontal: 1,
  },
  wPaint: {
    fontSize: 28,
    fontWeight: "900",
    fontStyle: "italic",
    color: swatchWatchBrandPalette.pink,
    textShadowColor: "rgba(123,46,255,0.45)",
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 5,
    transform: [{ skewX: "-8deg" }],
  },
  wTail: {
    position: "absolute",
    right: -7,
    top: 18,
    width: 14,
    height: 2,
    borderRadius: 6,
    backgroundColor: "#ff7fcc",
    transform: [{ rotate: "-30deg" }],
    opacity: 0.9,
  },
  graphicSet: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
});
