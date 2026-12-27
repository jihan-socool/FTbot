import { useState } from "react";
import { View } from "react-native";
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from "react-native-svg";
import { linePath } from "../../lib/home/business";
import { useHomePalette } from "../../lib/home/palette";

const DOT = 7;

export function LineChart({ id, values, height, grid = false }: { id: string; values: readonly number[]; height: number; grid?: boolean }) {
  const palette = useHomePalette();
  const [width, setWidth] = useState(0);
  const across = Math.max(0, width - DOT);
  const down = height - DOT;
  const line = linePath(values, across, down);
  const last = values.at(-1) ?? 0;
  const endY = down - (last / (Math.max(...values, 0) || 1)) * down;
  return (
    <View accessible={false} style={{ height }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {width && line ? (
        <Svg width={width} height={height} viewBox={`0 ${-DOT} ${width} ${height}`}>
          <Defs>
            <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={palette.accent} stopOpacity={0.3} />
              <Stop offset="1" stopColor={palette.accent} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          {grid
            ? [0.02, 0.33, 0.65, 0.98].map((at) => (
                <Line key={at} x1={0} x2={width} y1={down * at} y2={down * at} stroke={palette.line} strokeWidth={1} strokeDasharray="3 4" />
              ))
            : null}
          <Path d={`${line} L${across} ${down} L0 ${down} Z`} fill={`url(#${id})`} />
          <Path d={line} fill="none" stroke={palette.accent} strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" />
          <Circle cx={across} cy={endY} r={DOT} fill={palette.accent} opacity={0.18} />
          <Circle cx={across} cy={endY} r={4.2} fill={palette.accent} stroke={palette.raised} strokeWidth={1.6} />
        </Svg>
      ) : null}
    </View>
  );
}
