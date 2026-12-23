/** Where the posts of the bar are published. */
export interface SocialNetwork {
  /** Publishes a picture with its text. Throws a short code when the network refuses or cannot be reached. */
  publish(imageUrl: string, caption: string): Promise<void>;
}
