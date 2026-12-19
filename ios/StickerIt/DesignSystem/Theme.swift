import SwiftUI

enum Theme {
    static let cardCorner: CGFloat = 16
    static let tileCorner: CGFloat = 14
    static let canvasCorner: CGFloat = 22
    static let spacing: CGFloat = 16

    static let tileBackground = Color(.secondarySystemBackground)
    static let groupedCard = Color(.secondarySystemGroupedBackground)
}

/// SF Symbol on a small tinted square, used at the start of list rows.
struct IconBadge: View {
    let symbol: String
    var tint: Color = .accentColor
    var size: CGFloat = 34

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: size * 0.46, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(tint, in: RoundedRectangle(cornerRadius: size * 0.26, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// Full width primary action, the same height everywhere.
struct PrimaryButtonLabel: View {
    let title: String
    var symbol: String?

    var body: some View {
        HStack(spacing: 8) {
            if let symbol { Image(systemName: symbol) }
            Text(title)
        }
        .font(.body.weight(.semibold))
        .frame(maxWidth: .infinity)
        .frame(height: 30)
    }
}

extension View {
    func primaryActionStyle() -> some View {
        buttonStyle(.borderedProminent)
            .controlSize(.large)
            .buttonBorderShape(.roundedRectangle(radius: 14))
    }

    func secondaryActionStyle() -> some View {
        buttonStyle(.bordered)
            .controlSize(.large)
            .buttonBorderShape(.roundedRectangle(radius: 14))
    }
}

/// Small grey caption with an optional icon.
struct FootnoteLabel: View {
    let text: String
    var symbol: String?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            if let symbol {
                Image(systemName: symbol)
                    .imageScale(.small)
            }
            Text(text)
                .fixedSize(horizontal: false, vertical: true)
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
    }
}
