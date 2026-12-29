// A list you can reorder by dragging the ≡ handle on each row.
// Built on React Native's own gesture system, so it works in Expo Go and in the browser.
import { useEffect, useRef, useState } from 'react';
import { Animated, PanResponder, View } from 'react-native';

export default function DraggableList({ data, keyExtractor, renderItem, onReorder, rowHeight = 60, onDragChange }) {
  const [order, setOrder] = useState(data);
  const [active, setActive] = useState(null); // position of the row being dragged

  // Refs so the gesture handlers (created once) always see the latest values.
  const orderRef = useRef(order);
  orderRef.current = order;
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;
  const onDragChangeRef = useRef(onDragChange);
  onDragChangeRef.current = onDragChange;
  const draggingRef = useRef(false);
  const hoverRef = useRef(null);
  const dy = useRef(new Animated.Value(0)).current;
  const shifts = useRef({});      // row key -> how far it's nudged up/down to make room
  const responders = useRef({});  // position -> gesture handler

  // Take in new data from the screen, but never in the middle of a drag.
  useEffect(() => { if (!draggingRef.current) setOrder(data); }, [data]);

  const shiftFor = key => (shifts.current[key] ||= new Animated.Value(0));

  function makeRoom(from, to) {
    orderRef.current.forEach((item, i) => {
      if (i === from) return;
      let target = 0;
      if (from < to && i > from && i <= to) target = -rowHeight;
      if (from > to && i >= to && i < from) target = rowHeight;
      Animated.timing(shiftFor(keyExtractor(item)), { toValue: target, duration: 120, useNativeDriver: false }).start();
    });
  }

  function finish(from) {
    const to = hoverRef.current ?? from;
    const next = [...orderRef.current];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    Object.values(shifts.current).forEach(v => { v.stopAnimation(); v.setValue(0); });
    dy.setValue(0);
    draggingRef.current = false;
    hoverRef.current = null;
    setActive(null);
    setOrder(next);
    onDragChangeRef.current?.(false);
    if (from !== to) onReorderRef.current?.(next);
  }

  function handlerFor(position) {
    if (!responders.current[position]) {
      responders.current[position] = PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false, // don't let the page scroll steal the drag
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: () => {
          draggingRef.current = true;
          hoverRef.current = position;
          dy.setValue(0);
          setActive(position);
          onDragChangeRef.current?.(true);
        },
        onPanResponderMove: (_, g) => {
          dy.setValue(g.dy);
          const last = orderRef.current.length - 1;
          const to = Math.max(0, Math.min(last, position + Math.round(g.dy / rowHeight)));
          if (to !== hoverRef.current) {
            hoverRef.current = to;
            makeRoom(position, to);
          }
        },
        onPanResponderRelease: () => finish(position),
        onPanResponderTerminate: () => finish(position),
      });
    }
    return responders.current[position].panHandlers;
  }

  return (
    <View style={{ height: rowHeight * order.length }}>
      {order.map((item, i) => {
        const key = keyExtractor(item);
        const isActive = i === active;
        return (
          <Animated.View
            key={key}
            style={{
              position: 'absolute', left: 0, right: 0, top: i * rowHeight, height: rowHeight,
              transform: [{ translateY: isActive ? dy : shiftFor(key) }],
              zIndex: isActive ? 10 : 0,
              elevation: isActive ? 8 : 0,
            }}
          >
            {renderItem({ item, index: i, active: isActive, isLast: i === order.length - 1, dragHandleProps: handlerFor(i) })}
          </Animated.View>
        );
      })}
    </View>
  );
}
