using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddSingleton<RoundStore>();

var app = builder.Build();

app.UseDefaultFiles();
app.UseStaticFiles();

app.MapPost("/api/rounds", (StartRoundRequest request, RoundStore rounds) =>
{
    var moves = request.Moves;
    if (moves is null)
    {
        return Results.BadRequest(new { error = "Use an odd number of at least three moves." });
    }

    var validationError = ValidateMoves(moves);
    if (validationError is not null)
    {
        return Results.BadRequest(new { error = validationError });
    }

    var round = rounds.Create(moves);
    return Results.Ok(new StartRoundResponse(round.Id, round.Commitment));
});

app.MapPost("/api/rounds/{roundId:guid}/play", (Guid roundId, PlayRoundRequest request, RoundStore rounds) =>
{
    if (!rounds.TryGet(roundId, out var pendingRound))
    {
        return Results.NotFound(new { error = "This round has expired or has already been played." });
    }

    var playerMove = request.Move?.Trim();
    var playerIndex = Array.FindIndex(pendingRound.Moves, move =>
        string.Equals(move, playerMove, StringComparison.OrdinalIgnoreCase));
    if (playerIndex < 0)
    {
        return Results.BadRequest(new { error = "Choose one of the moves in this round." });
    }

    if (!rounds.TryTake(roundId, out var round))
    {
        return Results.Conflict(new { error = "This round has already been played." });
    }

    var difference = (playerIndex - round.ComputerIndex + round.Moves.Length) % round.Moves.Length;
    var result = difference == 0
        ? "draw"
        : difference <= round.Moves.Length / 2
            ? "win"
            : "lose";

    return Results.Ok(new PlayRoundResponse(
        playerMove!,
        round.Moves[round.ComputerIndex],
        result,
        round.Key,
        round.Nonce,
        round.Commitment,
        round.Moves));
});

app.Run();

static string? ValidateMoves(string[] moves)
{
    if (moves.Length < 3 || moves.Length % 2 == 0)
    {
        return "Use an odd number of at least three moves.";
    }

    if (moves.Any(move => string.IsNullOrWhiteSpace(move) || move.Trim().Length > 32))
    {
        return "Every move needs a name between 1 and 32 characters.";
    }

    if (moves.Select(move => move.Trim()).Distinct(StringComparer.OrdinalIgnoreCase).Count() != moves.Length)
    {
        return "Move names must be unique.";
    }

    return null;
}

public sealed record StartRoundRequest(string[]? Moves);
public sealed record PlayRoundRequest(string? Move);
public sealed record StartRoundResponse(Guid RoundId, string Commitment);
public sealed record PlayRoundResponse(
    string PlayerMove,
    string ComputerMove,
    string Result,
    string Key,
    string Nonce,
    string Commitment,
    string[] Moves);

public sealed class RoundStore
{
    private static readonly TimeSpan RoundLifetime = TimeSpan.FromMinutes(30);
    private readonly ConcurrentDictionary<Guid, PendingRound> _rounds = new();

    public PendingRound Create(string[] moves)
    {
        RemoveExpiredRounds();

        var normalizedMoves = moves.Select(move => move.Trim()).ToArray();
        var computerIndex = RandomNumberGenerator.GetInt32(normalizedMoves.Length);
        var key = RandomNumberGenerator.GetBytes(32);
        var nonce = Convert.ToBase64String(RandomNumberGenerator.GetBytes(16));
        var payload = $"{normalizedMoves[computerIndex]}\n{nonce}\n{string.Join("\n", normalizedMoves)}";
        var commitment = Convert.ToHexString(HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(payload)))
            .ToLowerInvariant();
        var id = Guid.NewGuid();
        var round = new PendingRound(id, normalizedMoves, computerIndex, Convert.ToBase64String(key), nonce, commitment, DateTimeOffset.UtcNow);

        _rounds[id] = round;
        return round;
    }

    public bool TryGet(Guid id, out PendingRound round)
    {
        if (_rounds.TryGetValue(id, out var pendingRound) &&
            pendingRound.CreatedAt + RoundLifetime > DateTimeOffset.UtcNow)
        {
            round = pendingRound;
            return true;
        }

        _rounds.TryRemove(id, out _);
        round = null!;
        return false;
    }

    public bool TryTake(Guid id, out PendingRound round)
    {
        if (_rounds.TryRemove(id, out var pendingRound) &&
            pendingRound.CreatedAt + RoundLifetime > DateTimeOffset.UtcNow)
        {
            round = pendingRound;
            return true;
        }

        round = null!;
        return false;
    }

    private void RemoveExpiredRounds()
    {
        var expiration = DateTimeOffset.UtcNow - RoundLifetime;
        foreach (var round in _rounds)
        {
            if (round.Value.CreatedAt < expiration)
            {
                _rounds.TryRemove(round.Key, out _);
            }
        }
    }
}

public sealed record PendingRound(
    Guid Id,
    string[] Moves,
    int ComputerIndex,
    string Key,
    string Nonce,
    string Commitment,
    DateTimeOffset CreatedAt);
