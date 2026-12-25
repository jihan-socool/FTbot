import Svg, { Circle, Ellipse } from "react-native-svg";

export function PlanetMark({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="64 64 896 896">
      <Circle cx={512} cy={512} r={448} fill={color} />
      <Circle cx={512} cy={512} r={388} fill="none" stroke="#FFFFFF" strokeWidth={19} opacity={0.25} />
      <Circle cx={512} cy={512} r={328} fill="none" stroke="#FFFFFF" strokeWidth={19} opacity={0.48} />
      <Circle cx={512} cy={512} r={266.5} fill="#FFFFFF" />
      <Ellipse cx={488.5} cy={481} rx={50} ry={99} fill={color} />
      <Ellipse cx={648.5} cy={481} rx={50} ry={99} fill={color} />
    </Svg>
  );
}
