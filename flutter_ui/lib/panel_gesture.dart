import 'package:material_ui/material_ui.dart';

/// Dispatched by a locally scrollable horizontal block (code block / wide
/// table) when its own scroll reaches an edge and the gesture keeps dragging
/// outward. The surrounding conversation turns this into a panel swipe.
class PanelEdgeSwipeNotification extends Notification {
  PanelEdgeSwipeNotification({required this.dx});

  /// Pointer delta accumulated past the scroll boundary.
  final double dx;
}

/// Horizontal scroller that lets local scrolling win while content moves and
/// hands off to the panel gesture once the content is pinned to an edge.
class PanelAwareHorizontalScroll extends StatefulWidget {
  const PanelAwareHorizontalScroll({
    super.key,
    required this.child,
  });

  final Widget child;

  @override
  State<PanelAwareHorizontalScroll> createState() =>
      _PanelAwareHorizontalScrollState();
}

class _PanelAwareHorizontalScrollState
    extends State<PanelAwareHorizontalScroll> {
  final ScrollController _controller = ScrollController();
  double _edgeDx = 0;
  bool _handedOff = false;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _onPointerDown(PointerDownEvent event) {
    _edgeDx = 0;
    _handedOff = false;
  }

  void _onPointerMove(PointerMoveEvent event) {
    if (_handedOff || !_controller.hasClients) return;
    final position = _controller.position;
    if (position.maxScrollExtent <= 0) return;
    final dx = event.delta.dx;
    final atStart = position.pixels <= position.minScrollExtent + 0.5 && dx > 0;
    final atEnd =
        position.pixels >= position.maxScrollExtent - 0.5 && dx < 0;
    if (!atStart && !atEnd) {
      _edgeDx = 0;
      return;
    }
    _edgeDx += dx;
    if (_edgeDx.abs() >= 48) {
      _handedOff = true;
      PanelEdgeSwipeNotification(dx: _edgeDx).dispatch(context);
    }
  }

  void _onPointerEnd(PointerEvent event) {
    _edgeDx = 0;
  }

  @override
  Widget build(BuildContext context) {
    return Listener(
      onPointerDown: _onPointerDown,
      onPointerMove: _onPointerMove,
      onPointerUp: _onPointerEnd,
      onPointerCancel: _onPointerEnd,
      child: SingleChildScrollView(
        controller: _controller,
        scrollDirection: Axis.horizontal,
        physics: const ClampingScrollPhysics(),
        child: widget.child,
      ),
    );
  }
}
