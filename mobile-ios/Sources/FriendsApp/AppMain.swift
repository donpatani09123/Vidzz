import SwiftUI

@main
public struct FriendsApp: App {
    @State private var isAuthenticated = false
    @State private var currentUser: User? = nil
    @State private var selected = 0
    
    public init() {}
    
    public var body: some Scene {
        WindowGroup {
            if !isAuthenticated {
                PhoneAuthView { user in
                    self.currentUser = user

                    self.isAuthenticated = true
                }
            } else {
                TabView(selection: $selected) {
                    LiveCalls(stars: false, visible: selected == 0).tag(0)
                        .tabItem {
                            Label("Connect", systemImage: "waveform")
                        }
                    
                    GeoEventsView().tag(1)
                        .tabItem {
                            Label("Events", systemImage: "mappin.and.ellipse")
                        }
                    
                    LiveCalls(stars: true, visible: selected == 2).tag(2)
                        .tabItem {
                            Label("Stars", systemImage: "star.fill")
                        }
                    
                    SupportCareView().tag(3)
                        .tabItem {
                            Label("Care", systemImage: "headphones")
                        }
                }
                .tint(Color(red: 0.42, green: 0.36, blue: 0.91))
            }
        }
    }
}
