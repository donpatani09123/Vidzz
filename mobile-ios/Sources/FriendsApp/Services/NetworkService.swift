import Foundation
import Combine

public class NetworkService: ObservableObject {
    public static let shared = NetworkService()
    static let origin = (Bundle.main.object(forInfoDictionaryKey: "VibzzCallOrigin") as? String) ?? "http://localhost:4000"
    public let baseURL = NetworkService.origin + "/api"
    
    @Published public var authToken: String? = nil
    @Published public var currentUser: User? = nil
    
    private init() {}
    
    public func requestOtp(phoneNumber: String) async throws -> String {
        guard let url = URL(string: "\(baseURL)/auth/otp/request") else {
            throw URLError(.badURL)
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body = ["phoneNumber": phoneNumber]
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        
        let (data, _) = try await URLSession.shared.data(for: request)
        let json = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        guard json?["message"] != nil else { throw URLError(.badServerResponse) }
        return json?["devOtp"] as? String ?? ""
    }
    
    @MainActor public func verifyOtp(phoneNumber: String, code: String, role: UserRole) async throws -> User {
        guard let url = URL(string: "\(baseURL)/auth/otp/verify") else {
            throw URLError(.badURL)
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: Any] = [
            "phoneNumber": phoneNumber,
            "code": code,
            "role": role.rawValue
        ]
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        
        let (data, _) = try await URLSession.shared.data(for: request)
        struct Session: Decodable { let accessToken: String; let user: User }
        let session = try JSONDecoder().decode(Session.self, from: data)
        authToken = session.accessToken
        currentUser = session.user
        return session.user
    }
}
