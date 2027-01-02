from fastapi import FastAPI, HTTPException, BackgroundTasks, Depends, Request, Query
from fastapi.responses import StreamingResponse, JSONResponse, Response
from fastapi.middleware.cors import CORSMiddleware
import base64
import json
import traceback
from .models import (
    RecommendationCreate, RecommendationResponse, StockPrice, NewsArticle, 
    ELI5Request, ELI5Response, ThesisGenerateRequest, ThesisResponse,
    ExportPDFRequest, ExportNotionRequest,
    PodcastSingleStockRequest, PodcastPortfolioRequest, PodcastResponse,
    PerformanceMetricsResponse, MonthlyReturnsMatrix, PortfolioAllocation,
    PriceTargetCreate, PriceTargetResponse
)
from .market import (
    get_current_price, 
    search_stocks, 
    get_stock_details,
    get_stock_summary,
    get_stock_history_data,
    get_price_for_date,
    get_financials_data,
    get_balance_sheet_data,
    get_cash_flow_data,
    get_quarterly_data,
    get_dividends_data,
    get_earnings_data,
    generate_investment_thesis
)
from .news import (
    get_news_with_refresh,
    cache_news_for_ticker,
    explain_like_im_12
)
from .podcast import (
    generate_podcast_script,
    generate_tts_audio,
    get_company_name
)
from .db import supabase
from .logic import update_user_performance
from .performance import calculate_comprehensive_performance, compute_portfolio_allocation, compute_monthly_returns_matrix, update_all_users_cumulative_returns
from typing import List, Dict
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from datetime import datetime
import atexit

app = FastAPI()

# Initialize scheduler for cron jobs
scheduler = BackgroundScheduler(timezone='UTC')
scheduler.start()
atexit.register(lambda: scheduler.shutdown())

# CORS middleware - must be added before routes
# This ensures CORS headers are sent even on errors
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://www.alphaboard.theunicornlabs.com",
        "https://alphaboard.theunicornlabs.com",
        # Cloudflare Pages production alias (frontend host after the Render migration)
        "https://alphaboard.pages.dev",
        # Render origins, kept alive only for the parallel-running window during
        # the Fly cutover. Remove once the Render services are deleted.
        "https://alphaboard.onrender.com",
        "http://localhost:5173",
        "http://localhost:5174",
        "http://localhost:5175",
        "http://localhost:3000",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:5174",
        "http://127.0.0.1:5175",
    ],
    # Cloudflare Pages gives every branch and every commit its own preview
    # hostname (<hash>.alphaboard.pages.dev), so preview builds cannot be
    # enumerated in a static list the way Render's single URL could.
    allow_origin_regex=r"https://[a-z0-9-]+\.alphaboard\.pages\.dev",
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    allow_headers=["*"],
    expose_headers=["*"],
)

@app.get("/")
def read_root():
    return {"message": "Analyst Leaderboard API"}


@app.get("/health")
def health():
    """Liveness probe for the Fly.io health check.

    Deliberately does no work — no database call, no market data lookup. Fly
    polls this every 30s, and a health check that touched Supabase would turn a
    transient database blip into a machine restart.
    """
    return {"status": "healthy"}

@app.get("/market/search")
def search_market(q: str):
    return search_stocks(q)

@app.get("/market/price/{ticker}")
def get_price(ticker: str):
    price = get_current_price(ticker)
    if price is None:
        # Log gracefully instead of raising error
        print(f"[INFO] Unable to fetch price data for ticker: {ticker} - ticker may not exist or data unavailable")
        # Return a response with price as None instead of raising 404
        return {"ticker": ticker, "price": None, "available": False}
    
    # Update current_price for all recommendations with this ticker (OPEN and WATCHLIST only)
    try:
        # Update OPEN recommendations
        supabase.table("recommendations").update({
            "current_price": price
        }).eq("ticker", ticker).eq("status", "OPEN").execute()
        
        # Update WATCHLIST recommendations
        supabase.table("recommendations").update({
            "current_price": price
        }).eq("ticker", ticker).eq("status", "WATCHLIST").execute()
    except Exception as e:
        # Only log non-transient errors to reduce noise
        error_str = str(e)
        if '[Errno 35]' not in error_str and 'Resource temporarily unavailable' not in error_str:
            print(f"Error updating current_price for {ticker}: {e}")
        # Don't fail the request if DB update fails
    
    return {"ticker": ticker, "price": price, "available": True}

@app.get("/market/details/{ticker}")
def get_details(ticker: str):
    # Deprecated or for full load
    details = get_stock_details(ticker)
    if not details:
        raise HTTPException(status_code=404, detail="Stock details not found")
    return details

@app.get("/market/summary/{ticker}")
def get_summary_endpoint(ticker: str):
    return get_stock_summary(ticker)

@app.get("/market/history/{ticker}")
def get_history_endpoint(ticker: str, period: str = "1y", interval: str = "1d"):
    return get_stock_history_data(ticker, period, interval)

@app.get("/market/price/{ticker}/date/{date_str}")
def get_price_for_date_endpoint(ticker: str, date_str: str):
    """
    Get the close price for a specific date.
    date_str should be in YYYY-MM-DD format.
    """
    return get_price_for_date(ticker, date_str)

@app.get("/market/financials/income/{ticker}")
def get_income_endpoint(ticker: str):
    return get_financials_data(ticker)

@app.get("/market/financials/balance/{ticker}")
def get_balance_endpoint(ticker: str):
    return get_balance_sheet_data(ticker)

@app.get("/market/financials/cashflow/{ticker}")
def get_cashflow_endpoint(ticker: str):
    return get_cash_flow_data(ticker)

@app.get("/market/financials/quarterly/{ticker}")
def get_quarterly_endpoint(ticker: str):
    return get_quarterly_data(ticker)

@app.post("/market/financials/explain/{ticker}")
def explain_financials_endpoint(ticker: str, financials_data: dict):
    """Generate AI explanation for income statement data"""
    from .financials_explainer import explain_financials
    return explain_financials(ticker, financials_data.get("income", []))

@app.get("/market/dividends/{ticker}")
def get_dividends_endpoint(ticker: str):
    return get_dividends_data(ticker)

@app.get("/market/earnings/{ticker}")
def get_earnings_endpoint(ticker: str):
    return get_earnings_data(ticker)


@app.post("/recommendations")
def create_recommendation(rec: RecommendationCreate, background_tasks: BackgroundTasks):
    # 1. Get current price if entry price is 0 (market order) or validate
    current_price = get_current_price(rec.ticker)
    
    # 2. Insert into DB
    # Note: In a real app, we'd extract user_id from JWT token (Depends(get_current_user))
    # For this MVP, we expect the frontend to send the user_id or we mock it?
    # The Supabase client in frontend handles auth. 
    # The backend needs the user_id. 
    # We'll add a header or simplified payload for MVP since we are using supabase-js on frontend directly mostly?
    # Actually, for this backend to write as the user, it needs the user's token or we use service role (admin).
    # Using service role (in db.py) means we can write anything.
    # We'll ask frontend to pass 'user_id' in the body for now (insecure but fits MVP speed).
    # Wait, the Schema says `user_id` is FK to profiles.
    
    # Let's assume the request includes `user_id` (I need to update model or pass it separately)
    # I will update the model in memory or just expect it in a hacky way
    # Or better: Client sends a token, we verify.
    # Simplest MVP: Client sends user_id in header 'x-user-id'.
    pass

# Re-defining to include user_id from request body for security (not in URL)
@app.post("/recommendations/create")
async def create_rec_endpoint(request: Request, background_tasks: BackgroundTasks):
    try:
        # Parse request body to get user_id and recommendation data
        body = await request.json()
        if not body:
            return JSONResponse(
                status_code=400,
                content={"detail": "Request body is required"},
                headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
            )
        
        user_id = body.get('user_id')
        if not user_id:
            return JSONResponse(
                status_code=400,
                content={"detail": "user_id is required in request body"},
                headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
            )
        
        # Remove user_id from body before creating RecommendationCreate object
        rec_data = {k: v for k, v in body.items() if k != 'user_id'}
        
        try:
            rec = RecommendationCreate(**rec_data)
        except Exception as e:
            print(f"Error creating RecommendationCreate: {e}")
            print(f"rec_data: {rec_data}")
            return JSONResponse(
                status_code=400,
                content={"detail": f"Invalid recommendation data: {str(e)}"},
                headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
            )
        
        # Fetch current benchmark price to store? 
        # Logic.py handles calculation dynamically, but storing entry bench price is better.
        # I'll stick to logic.py approach.
        
        data = rec.dict()
        
        # The IRR target is mirrored onto the recommendation row AND appended to the
        # immutable price_targets audit trail, so read it without popping.
        target_irr = data.get('target_irr')
        timeframe_start = data.get('timeframe_start_months')
        timeframe_end = data.get('timeframe_end_months')
        
        data['user_id'] = user_id
        
        # DON'T set organization_id on recommendations - they follow the user's profile.organization_id
        # This allows recommendations to be portable when users move between organizations
        
        # Force entry price check - if entry_price is 0 or missing, try to fetch current price
        entry_price_raw = data.get('entry_price')
        if entry_price_raw is None or entry_price_raw == 0:
            try:
                price = get_current_price(data['ticker'])
                if price and price > 0:
                    data['entry_price'] = price
                else:
                    return JSONResponse(
                        status_code=400,
                        content={"detail": "Could not fetch price for ticker"},
                        headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
                    )
            except Exception as e:
                return JSONResponse(
                    status_code=400,
                    content={"detail": f"Could not fetch price: {str(e)}"},
                    headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
                )

        # Fetch and store entry benchmark price
        benchmark_ticker = data.get('benchmark_ticker', '^NSEI')
        try:
            from .market import get_current_price
            entry_bench_price = get_current_price(benchmark_ticker)
            if entry_bench_price:
                data['entry_benchmark_price'] = entry_bench_price
        except:
            pass  # Continue without benchmark price if fetch fails
        
        # Initialize portfolio balance if needed
        from .portfolio import get_portfolio_balance, calculate_position_size, update_portfolio_balance
        balance = get_portfolio_balance(user_id)
        available_balance = float(balance.get('available_cash', 1000000))
        
        # Handle weight and position_size calculation
        weight_pct = data.get('weight_pct')
        entry_price_raw = data.get('entry_price')
        
        if entry_price_raw is None:
            return JSONResponse(
                status_code=400,
                content={"detail": "Entry price is required"},
                headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
            )
        
        try:
            entry_price = float(entry_price_raw)
        except (ValueError, TypeError):
            return JSONResponse(
                status_code=400,
                content={"detail": "Entry price must be a valid number"},
                headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
            )
        
        if entry_price <= 0:
            return JSONResponse(
                status_code=400,
                content={"detail": "Entry price must be greater than 0"},
                headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
            )
        
        if weight_pct is not None:
            # User provided weight, validate it sums to 100% with other positions
            from .performance import validate_and_rebalance_weights
            validation_result = validate_and_rebalance_weights(user_id, weight_pct)
            
            if not validation_result['valid']:
                return JSONResponse(
                    status_code=400,
                    content={"detail": validation_result['error']},
                    headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
                )
            
            # Calculate invested_amount and position_size based on weight
            invested_amount, position_size = calculate_position_size(weight_pct, entry_price, available_balance)
            data['weight_pct'] = weight_pct
            data['invested_amount'] = invested_amount
            data['position_size'] = position_size
        else:
            # No weight provided, will be calculated in rebalance function
            data['weight_pct'] = None
            data['invested_amount'] = 0
            data['position_size'] = None
        
        # Use RPC function to bypass RLS (service role can't satisfy auth.uid() = user_id policy)
        try:
            # Prepare data for RPC function
            rpc_data = {
                "p_user_id": user_id,
                "p_ticker": data.get('ticker'),
                "p_action": data.get('action'),
                "p_entry_price": data.get('entry_price'),
                "p_current_price": data.get('current_price'),
                "p_target_price": data.get('target_price'),
                "p_stop_loss": data.get('stop_loss'),
                "p_benchmark_ticker": data.get('benchmark_ticker', '^NSEI'),
                "p_status": data.get('status', 'OPEN'),
                "p_thesis": data.get('thesis'),
                "p_images": data.get('images'),
                "p_entry_benchmark_price": data.get('entry_benchmark_price'),
                "p_weight_pct": data.get('weight_pct'),
                "p_invested_amount": data.get('invested_amount'),
                "p_position_size": data.get('position_size'),
                "p_target_irr": target_irr,
                "p_timeframe_start_months": timeframe_start,
                "p_timeframe_end_months": timeframe_end,
            }
            
            # Call RPC function
            print(f"Calling RPC create_recommendation with: {rpc_data}")
            try:
                rpc_result = supabase.rpc('create_recommendation', rpc_data).execute()
                print(f"RPC call succeeded. Result: {rpc_result}")
                print(f"RPC result.data: {rpc_result.data}, type: {type(rpc_result.data)}")
            except Exception as rpc_call_error:
                print(f"RPC call exception: {rpc_call_error}")
                import traceback
                traceback.print_exc()
                raise rpc_call_error
            
            if not rpc_result or not rpc_result.data:
                # Fallback to direct insert (might fail due to RLS)
                print("RPC returned no data, trying direct insert...")
                res = supabase.table("recommendations").insert(data).execute()
                if not res.data:
                    return JSONResponse(
                        status_code=500,
                        content={"detail": "Failed to create recommendation"},
                        headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
                    )
                created_rec = res.data[0]
                res_data = res.data
            else:
                # RPC returns JSONB (full record)
                # Supabase RPC returns the JSONB directly, might be wrapped in a list or dict
                print(f"RPC result data type: {type(rpc_result.data)}, value: {rpc_result.data}")
                
                if isinstance(rpc_result.data, dict):
                    # Direct JSONB object
                    created_rec = rpc_result.data
                    res_data = [created_rec]
                elif isinstance(rpc_result.data, list) and len(rpc_result.data) > 0:
                    # Wrapped in array
                    created_rec = rpc_result.data[0]
                    res_data = rpc_result.data
                elif isinstance(rpc_result.data, str):
                    # Might be UUID string if function returns UUID
                    # Fetch the record
                    rec_id = rpc_result.data
                    res = supabase.table("recommendations").select("*").eq("id", rec_id).execute()
                    if not res.data or len(res.data) == 0:
                        return JSONResponse(
                            status_code=500,
                            content={"detail": "Failed to retrieve created recommendation"},
                            headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
                        )
                    res_data = res.data
                else:
                    print(f"Unexpected RPC result format: {type(rpc_result.data)}, value: {rpc_result.data}")
                    # Fallback to direct insert
                    print("Falling back to direct insert due to unexpected RPC format...")
                    res = supabase.table("recommendations").insert(data).execute()
                    if not res.data:
                        return JSONResponse(
                            status_code=500,
                            content={"detail": f"RPC returned unexpected format ({type(rpc_result.data)}) and direct insert also failed"},
                            headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
                        )
                    res_data = res.data
        except Exception as rpc_error:
            # Fallback to direct insert if RPC fails
            print(f"RPC call failed, trying direct insert: {rpc_error}")
            import traceback
            traceback.print_exc()
            try:
                res = supabase.table("recommendations").insert(data).execute()
                if not res.data:
                    return JSONResponse(
                        status_code=500,
                        content={"detail": f"Failed to create recommendation: {str(rpc_error)}"},
                        headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
                    )
                res_data = res.data
            except Exception as insert_error:
                import traceback
                traceback.print_exc()
                return JSONResponse(
                    status_code=500,
                    content={"detail": f"Failed to create recommendation. RPC error: {str(rpc_error)}, Insert error: {str(insert_error)}"},
                    headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
                )
        
        # If an IRR target is provided, append it to the price_targets audit trail
        if target_irr is not None:
            try:
                irr_target_data = {
                    "user_id": user_id,
                    "ticker": data['ticker'],
                    "target_irr": float(target_irr),
                    "timeframe_start_months": timeframe_start,
                    "timeframe_end_months": timeframe_end,
                }
                # DON'T set organization_id - IRR targets follow user's current profile
                supabase.table("price_targets").insert(irr_target_data).execute()
            except Exception as e:
                # Log error but don't fail the recommendation creation
                print(f"Warning: Failed to create IRR target: {str(e)}")
        
        # Rebalance weights and calculate position_size for all positions
        from .performance import rebalance_portfolio_weights
        background_tasks.add_task(rebalance_portfolio_weights, user_id)
        
        # Update portfolio balance
        background_tasks.add_task(update_portfolio_balance, user_id)
            
        # Trigger performance update (both basic and comprehensive)
        background_tasks.add_task(update_user_performance, user_id)
        # Also trigger comprehensive performance recalculation in background
        background_tasks.add_task(calculate_comprehensive_performance, user_id)
        
        return JSONResponse(
            status_code=200,
            content=res_data[0] if isinstance(res_data, list) else res_data,
            headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
        )
    
    except HTTPException as e:
        return JSONResponse(
            status_code=e.status_code,
            content={"detail": e.detail},
            headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
        )
    except Exception as e:
        error_trace = traceback.format_exc()
        print(f"Error in create_rec_endpoint: {e}")
        print(f"Traceback: {error_trace}")
        return JSONResponse(
            status_code=500,
            content={"detail": f"Internal server error: {str(e)}"},
            headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
        )

@app.post("/watchlist/create")
async def create_watchlist_endpoint(request: Request):
    """
    Create a watchlist item. Simpler than recommendations - no portfolio calculations needed.
    """
    try:
        body = await request.json()
        if not body:
            return JSONResponse(
                status_code=400,
                content={"detail": "Request body is required"},
                headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
            )
        
        user_id = body.get('user_id')
        if not user_id:
            return JSONResponse(
                status_code=400,
                content={"detail": "user_id is required in request body"},
                headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
            )
        
        ticker = body.get('ticker')
        if not ticker:
            return JSONResponse(
                status_code=400,
                content={"detail": "ticker is required"},
                headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
            )
        
        # Prepare watchlist data
        watchlist_data = {
            "user_id": user_id,
            "ticker": ticker.strip().upper(),
            "action": "WATCH",
            "status": "WATCHLIST",
            "entry_price": body.get('entry_price'),  # Optional
            "benchmark_ticker": body.get('benchmark_ticker', '^NSEI'),
            "thesis": None,  # Watchlist items don't have thesis
            "images": None,  # Watchlist items don't have images
            "weight_pct": None,  # No portfolio allocation for watchlist
            "invested_amount": 0,
            "position_size": None,
        }
        
        # Use RPC function to bypass RLS
        try:
            rpc_data = {
                "p_user_id": user_id,
                "p_ticker": watchlist_data['ticker'],
                "p_action": watchlist_data['action'],
                "p_entry_price": watchlist_data['entry_price'] or 0,  # RPC requires numeric
                "p_current_price": None,
                "p_target_price": None,
                "p_stop_loss": None,
                "p_benchmark_ticker": watchlist_data['benchmark_ticker'],
                "p_status": watchlist_data['status'],
                "p_thesis": None,
                "p_images": None,
                "p_entry_benchmark_price": None,
                "p_weight_pct": None,
                "p_invested_amount": 0,
                "p_position_size": None,
            }
            
            rpc_result = supabase.rpc('create_recommendation', rpc_data).execute()
            
            if not rpc_result or not rpc_result.data:
                # Fallback to direct insert
                res = supabase.table("recommendations").insert(watchlist_data).execute()
                if not res.data:
                    return JSONResponse(
                        status_code=500,
                        content={"detail": "Failed to create watchlist item"},
                        headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
                    )
                res_data = res.data
            else:
                # Parse RPC result
                if isinstance(rpc_result.data, dict):
                    res_data = [rpc_result.data]
                elif isinstance(rpc_result.data, list):
                    res_data = rpc_result.data
                elif isinstance(rpc_result.data, str):
                    # Fetch by ID
                    rec_id = rpc_result.data
                    res = supabase.table("recommendations").select("*").eq("id", rec_id).execute()
                    if not res.data:
                        return JSONResponse(
                            status_code=500,
                            content={"detail": "Failed to retrieve created watchlist item"},
                            headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
                        )
                    res_data = res.data
                else:
                    # Fallback
                    res = supabase.table("recommendations").insert(watchlist_data).execute()
                    if not res.data:
                        return JSONResponse(
                            status_code=500,
                            content={"detail": "Failed to create watchlist item"},
                            headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
                        )
                    res_data = res.data
        except Exception as rpc_error:
            # Fallback to direct insert
            print(f"RPC call failed for watchlist, trying direct insert: {rpc_error}")
            import traceback
            traceback.print_exc()
            try:
                res = supabase.table("recommendations").insert(watchlist_data).execute()
                if not res.data:
                    return JSONResponse(
                        status_code=500,
                        content={"detail": f"Failed to create watchlist item: {str(rpc_error)}"},
                        headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
                    )
                res_data = res.data
            except Exception as insert_error:
                import traceback
                traceback.print_exc()
                return JSONResponse(
                    status_code=500,
                    content={"detail": f"Failed to create watchlist item. RPC error: {str(rpc_error)}, Insert error: {str(insert_error)}"},
                    headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
                )
        
        return JSONResponse(
            status_code=200,
            content=res_data[0] if isinstance(res_data, list) else res_data,
            headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
        )
    
    except Exception as e:
        error_trace = traceback.format_exc()
        print(f"Error in create_watchlist_endpoint: {e}")
        print(f"Traceback: {error_trace}")
        return JSONResponse(
            status_code=500,
            content={"detail": f"Internal server error: {str(e)}"},
            headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
        )

@app.delete("/watchlist/{recommendation_id}")
def delete_watchlist_item(request: Request, recommendation_id: str, user_id: str = Query(...)):
    """
    Delete a watchlist item (recommendation with status='WATCHLIST').
    Uses service role to bypass RLS.
    """
    try:
        if not user_id:
            return JSONResponse(
                status_code=400,
                content={"detail": "user_id is required"},
                headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
            )
        
        # Verify the recommendation exists and belongs to the user
        res = supabase.table("recommendations").select("*").eq("id", recommendation_id).eq("user_id", user_id).execute()
        
        if not res.data or len(res.data) == 0:
            return JSONResponse(
                status_code=404,
                content={"detail": "Watchlist item not found"},
                headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
            )
        
        rec = res.data[0]
        
        # Verify it's a watchlist item
        if rec.get('status') != 'WATCHLIST':
            return JSONResponse(
                status_code=400,
                content={"detail": "Item is not a watchlist item"},
                headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
            )
        
        # Delete using service role (bypasses RLS)
        delete_res = supabase.table("recommendations").delete().eq("id", recommendation_id).eq("user_id", user_id).execute()
        
        return JSONResponse(
            status_code=200,
            content={"status": "deleted", "id": recommendation_id},
            headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
        )
    
    except Exception as e:
        error_trace = traceback.format_exc()
        print(f"Error in delete_watchlist_item: {e}")
        print(f"Traceback: {error_trace}")
        return JSONResponse(
            status_code=500,
            content={"detail": f"Internal server error: {str(e)}"},
            headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
        )

@app.get("/leaderboard")
def get_leaderboard():
    # Fetch performance table sorted by alpha
    res = supabase.table("performance").select("*, profiles(username)").order("alpha_pct", desc=True).execute()
    return res.data

@app.post("/update-stats/{user_id}")
def trigger_update(user_id: str):
    update_user_performance(user_id)
    return {"status": "updated"}

# PRICE TARGET ENDPOINTS

@app.post("/price-targets", response_model=PriceTargetResponse)
def create_price_target(price_target: PriceTargetCreate, user_id: str = Query(...)):
    """
    Create a new IRR target for a user+ticker combination.
    Targets are immutable once created.

    Analysts publish an annualised IRR over a horizon bucket. An absolute
    target_price is still accepted from legacy clients but is deprecated.
    """
    try:
        print(
            f"Creating IRR target for user_id={user_id}, ticker={price_target.ticker}, "
            f"target_irr={price_target.target_irr}, "
            f"timeframe={price_target.timeframe_start_months}-{price_target.timeframe_end_months}"
        )

        # DON'T fetch organization_id - targets follow user's current profile
        data = {
            "user_id": user_id,
            "ticker": price_target.ticker,
        }
        if price_target.target_irr is not None:
            data["target_irr"] = float(price_target.target_irr)
            data["timeframe_start_months"] = price_target.timeframe_start_months
            data["timeframe_end_months"] = price_target.timeframe_end_months
        # Legacy path: absolute price target with an optional single date.
        if price_target.target_price is not None:
            data["target_price"] = float(price_target.target_price)
            data["target_date"] = (
                price_target.target_date.isoformat() if price_target.target_date else None
            )
        # organization_id is NOT set - follows user's profile.organization_id
        
        print(f"Inserting price target data: {data}")
        
        try:
            res = supabase.table("price_targets").insert(data).execute()
            print(f"Insert response: {res}")
        except Exception as insert_error:
            print(f"Supabase insert exception: {type(insert_error).__name__}: {str(insert_error)}")
            import traceback
            traceback.print_exc()
            raise HTTPException(status_code=500, detail=f"Database insert error: {str(insert_error)}")
        
        # Check for errors in the response (Supabase Python client may raise exceptions instead)
        if hasattr(res, 'error') and res.error:
            print(f"Supabase error in response: {res.error}")
            error_msg = str(res.error) if isinstance(res.error, dict) else res.error
            raise HTTPException(status_code=500, detail=f"Database error: {error_msg}")
        
        if not res.data or len(res.data) == 0:
            print(f"No data returned from insert. Response object: {res}, type: {type(res)}")
            raise HTTPException(status_code=500, detail="Failed to create price target - no data returned")
        
        print(f"Successfully created price target: {res.data[0]}")
        return res.data[0]
    except HTTPException:
        # Re-raise HTTP exceptions as-is
        raise
    except Exception as e:
        print(f"Unexpected exception creating price target: {type(e).__name__}: {str(e)}")
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error creating price target: {str(e)}")

@app.get("/price-targets/{ticker}")
def get_price_targets(ticker: str, user_id: str = Query(...)):
    """
    Get all price targets for current user's ticker, ordered by creation date.
    """
    try:
        res = supabase.table("price_targets")\
            .select("*")\
            .eq("user_id", user_id)\
            .eq("ticker", ticker)\
            .order("created_at", desc=False)\
            .execute()
        
        return res.data
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error fetching price targets: {str(e)}")

@app.get("/price-targets/analyst/{analyst_user_id}/{ticker}")
def get_analyst_price_targets(analyst_user_id: str, ticker: str):
    """
    Get all price targets for a specific analyst's ticker, ordered by creation date.
    Used for displaying in analyst profile.
    """
    try:
        res = supabase.table("price_targets")\
            .select("*")\
            .eq("user_id", analyst_user_id)\
            .eq("ticker", ticker)\
            .order("created_at", desc=False)\
            .execute()
        
        return res.data
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error fetching analyst price targets: {str(e)}")

# NEWS ENDPOINTS

@app.get("/news/{ticker}")
def get_news(ticker: str, force_refresh: bool = False):
    """
    Get news for a ticker. 
    - Checks cache first (last 7 days)
    - If cache miss (< 5 articles) or force_refresh=True, fetches 25 recent articles
    - Summarizes articles with GPT and caches them
    """
    try:
        news = get_news_with_refresh(ticker, force_refresh=force_refresh)
        return {"ticker": ticker, "articles": news, "count": len(news)}
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error fetching news: {str(e)}")

@app.post("/news/eli5")
def get_eli5_summary(request: ELI5Request):
    """
    Generate an ELI5 (Explain Like I'm 12) summary for an article
    """
    try:
        eli5_summary = explain_like_im_12(request.content, request.headline)
        return ELI5Response(eli5_summary=eli5_summary)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error generating ELI5 summary: {str(e)}")

@app.post("/news/refresh/{ticker}")
def refresh_news(ticker: str, background_tasks: BackgroundTasks):
    """
    Manually trigger news refresh for a ticker (runs in background)
    """
    background_tasks.add_task(cache_news_for_ticker, ticker)
    return {"status": "refresh_scheduled", "ticker": ticker}

# AI THESIS ENDPOINTS

@app.post("/api/ai/generateThesis", response_model=ThesisResponse)
def generate_thesis(request: ThesisGenerateRequest):
    """
    Generate AI-powered investment thesis for a stock.
    Aggregates fundamentals, technicals, and sentiment data.
    """
    try:
        thesis_data = generate_investment_thesis(request.ticker, request.analyst_notes)
        
        # Convert to response model
        return ThesisResponse(
            ticker=thesis_data.get("ticker", request.ticker),
            generated_at=thesis_data.get("generated_at", ""),
            summary=thesis_data.get("summary", ""),
            bullCase=thesis_data.get("bullCase", ""),
            bearCase=thesis_data.get("bearCase", ""),
            baseCase=thesis_data.get("baseCase", ""),
            risks=thesis_data.get("risks", []),
            catalysts=thesis_data.get("catalysts", []),
            rating=thesis_data.get("rating", "Hold"),
            ratingJustification=thesis_data.get("ratingJustification", "")
        )
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error generating thesis: {str(e)}")

@app.post("/api/export/pdf")
def export_pdf(request: ExportPDFRequest):
    """
    Export thesis to PDF (server-side).
    Note: For MVP, we'll return the thesis data and let frontend handle PDF generation.
    In production, use reportlab or weasyprint here.
    """
    # For now, return thesis data - frontend will handle PDF generation
    return {
        "status": "success",
        "thesis": request.thesis.dict(),
        "message": "Use client-side PDF generation"
    }

@app.post("/api/export/notion")
def export_notion(request: ExportNotionRequest):
    """
    Export thesis to Notion page.
    Requires NOTION_API_KEY and NOTION_DATABASE_ID environment variables.
    """
    try:
        import os
        notion_api_key = os.getenv("NOTION_API_KEY")
        notion_database_id = os.getenv("NOTION_DATABASE_ID")
        
        if not notion_api_key:
            raise HTTPException(
                status_code=500, 
                detail="Notion API key not configured. Set NOTION_API_KEY environment variable."
            )
        
        # For MVP, return instructions
        # In production, use notion-sdk-py to create page
        return {
            "status": "not_implemented",
            "message": "Notion export requires notion-sdk-py. Install with: pip install notion-sdk",
            "thesis": request.thesis.dict()
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error exporting to Notion: {str(e)}")

# PODCAST ENDPOINTS

@app.post("/api/podcast/generate", response_model=PodcastResponse)
async def generate_podcast(request: Request):
    """
    Generate FinPod AI podcast script and TTS audio.
    Accepts either single-stock or portfolio request format.
    Saves podcast to database if user_id is provided in request body.
    """
    try:
        # Parse request body
        body = await request.json()
        user_id = body.get("user_id")
        request_type = body.get("type")
        
        print(f"DEBUG: Received request - type: {request_type}, user_id: {user_id}")
        print(f"DEBUG: Full request body keys: {list(body.keys())}")
        
        if request_type == "single-stock":
            ticker = body.get("ticker")
            company_name = body.get("companyName")
            news = body.get("news", [])
            
            if not ticker or not company_name:
                raise HTTPException(status_code=400, detail="Missing ticker or companyName for single-stock podcast")
            
            # Generate script
            script_result = generate_podcast_script(
                request_type="single-stock",
                ticker=ticker,
                company_name=company_name,
                news=news
            )
            
            # Generate TTS audio
            audio_bytes = None
            audio_base64 = None
            try:
                audio_bytes = generate_tts_audio(script_result.get("script", ""))
                audio_base64 = base64.b64encode(audio_bytes).decode('utf-8')
            except Exception as tts_error:
                print(f"TTS generation failed, returning script only: {tts_error}")
                # Continue without audio - script is still valuable
            
            podcast_title = script_result.get("podcastTitle", f"Quick Take: {ticker}")
            duration = script_result.get("duration", "30-45 seconds")
            script = script_result.get("script", "")
            key_points = script_result.get("keyPoints", [])
            
            # Save to database if user_id provided
            podcast_id = None
            print(f"DEBUG: About to save - user_id: {user_id}, type: {type(user_id)}")
            if user_id:
                try:
                    podcast_data = {
                        "user_id": str(user_id),  # Ensure it's a string/UUID format
                        "podcast_type": "single-stock",
                        "ticker": ticker,
                        "company_name": company_name,
                        "podcast_title": podcast_title,
                        "duration": duration,
                        "script": script,
                        "audio_base64": audio_base64,
                        "key_points": key_points if key_points else []
                    }
                    print(f"DEBUG: Podcast data to insert: {list(podcast_data.keys())}")
                    print(f"DEBUG: user_id value: {podcast_data['user_id']}")
                    print(f"Saving single-stock podcast for user {user_id}, ticker {ticker}")
                    
                    result = supabase.table("podcasts").insert(podcast_data).execute()
                    print(f"DEBUG: Insert result type: {type(result)}")
                    print(f"DEBUG: Insert result: {result}")
                    print(f"DEBUG: Has data attr: {hasattr(result, 'data')}")
                    print(f"DEBUG: Has error attr: {hasattr(result, 'error')}")
                    
                    # Check for errors first
                    if hasattr(result, 'error') and result.error:
                        print(f"✗ Supabase error: {result.error}")
                        raise Exception(f"Supabase insert error: {result.error}")
                    
                    # Check for data
                    if hasattr(result, 'data'):
                        if result.data and len(result.data) > 0:
                            podcast_id = result.data[0].get("id")
                            print(f"✓ Successfully saved podcast with ID: {podcast_id}")
                        else:
                            print(f"⚠ Warning: Insert returned no data. Result: {result}")
                            # Try to get more info
                            if hasattr(result, 'count'):
                                print(f"Result count: {result.count}")
                    else:
                        # Try to access result directly if it's a dict
                        if isinstance(result, dict):
                            if 'data' in result and result['data']:
                                podcast_id = result['data'][0].get("id")
                                print(f"✓ Successfully saved podcast with ID: {podcast_id}")
                            elif 'error' in result:
                                print(f"✗ Error in result dict: {result['error']}")
                                raise Exception(f"Supabase insert error: {result['error']}")
                        else:
                            print(f"⚠ Warning: Unexpected result structure. Result type: {type(result)}, Result: {result}")
                except Exception as save_error:
                    import traceback
                    print(f"✗ Exception saving podcast to database: {save_error}")
                    traceback.print_exc()
                    # Continue even if save fails - don't break the request
            else:
                print("⚠ No user_id provided in request, skipping database save")
            
            return PodcastResponse(
                podcastTitle=podcast_title,
                duration=duration,
                script=script,
                keyPoints=key_points,
                audioBase64=audio_base64
            )
            
        elif request_type == "portfolio":
            week_start = body.get("weekStart")
            week_end = body.get("weekEnd")
            portfolio_news = body.get("portfolioNews", {})
            
            if not week_start or not week_end:
                raise HTTPException(status_code=400, detail="Missing weekStart or weekEnd for portfolio podcast")
            
            # Generate script
            script_result = generate_podcast_script(
                request_type="portfolio",
                week_start=week_start,
                week_end=week_end,
                portfolio_news=portfolio_news
            )
            
            # Generate TTS audio
            audio_bytes = None
            audio_base64 = None
            try:
                audio_bytes = generate_tts_audio(script_result.get("script", ""))
                audio_base64 = base64.b64encode(audio_bytes).decode('utf-8')
            except Exception as tts_error:
                print(f"TTS generation failed, returning script only: {tts_error}")
                # Continue without audio - script is still valuable
            
            # Convert highlights to PodcastHighlight objects
            highlights = []
            if script_result.get("highlights"):
                for h in script_result.get("highlights", []):
                    highlights.append({
                        "ticker": h.get("ticker", ""),
                        "summary": h.get("summary", "")
                    })
            
            podcast_title = script_result.get("podcastTitle", "Your Weekly Portfolio Roundup")
            duration = script_result.get("duration", "60-90 seconds")
            script = script_result.get("script", "")
            
            # Save to database if user_id provided
            podcast_id = None
            print(f"DEBUG: user_id received: {user_id}, type: {type(user_id)}")
            if user_id:
                try:
                    podcast_data = {
                        "user_id": str(user_id),  # Ensure it's a string
                        "podcast_type": "portfolio",
                        "podcast_title": podcast_title,
                        "duration": duration,
                        "script": script,
                        "audio_base64": audio_base64,
                        "highlights": highlights if highlights else [],
                        "week_start": week_start,
                        "week_end": week_end
                    }
                    print(f"Saving portfolio podcast for user {user_id}, week {week_start} to {week_end}")
                    print(f"Podcast data keys: {list(podcast_data.keys())}")
                    result = supabase.table("podcasts").insert(podcast_data).execute()
                    print(f"DEBUG: Portfolio insert result type: {type(result)}")
                    print(f"DEBUG: Portfolio insert result: {result}")
                    print(f"DEBUG: Has data attr: {hasattr(result, 'data')}")
                    print(f"DEBUG: Has error attr: {hasattr(result, 'error')}")
                    
                    # Check for errors first
                    if hasattr(result, 'error') and result.error:
                        print(f"✗ Supabase error: {result.error}")
                        raise Exception(f"Supabase insert error: {result.error}")
                    
                    # Check for data
                    if hasattr(result, 'data'):
                        if result.data and len(result.data) > 0:
                            podcast_id = result.data[0].get("id")
                            print(f"✓ Successfully saved portfolio podcast with ID: {podcast_id}")
                        else:
                            print(f"⚠ Warning: Insert returned no data. Result: {result}")
                            if hasattr(result, 'count'):
                                print(f"Result count: {result.count}")
                    else:
                        # Try to access result directly if it's a dict
                        if isinstance(result, dict):
                            if 'data' in result and result['data']:
                                podcast_id = result['data'][0].get("id")
                                print(f"✓ Successfully saved portfolio podcast with ID: {podcast_id}")
                            elif 'error' in result:
                                print(f"✗ Error in result dict: {result['error']}")
                                raise Exception(f"Supabase insert error: {result['error']}")
                        else:
                            print(f"⚠ Warning: Unexpected result structure. Result type: {type(result)}, Result: {result}")
                except Exception as save_error:
                    import traceback
                    print(f"✗ Failed to save podcast to database: {save_error}")
                    traceback.print_exc()
                    # Continue even if save fails - don't break the request
            else:
                print("⚠ No user_id provided, skipping save")
            
            return PodcastResponse(
                podcastTitle=podcast_title,
                duration=duration,
                script=script,
                highlights=highlights if highlights else None,
                audioBase64=audio_base64
            )
            
        else:
            raise HTTPException(status_code=400, detail=f"Invalid request type: {request_type}. Must be 'single-stock' or 'portfolio'")
            
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error generating podcast: {str(e)}")

@app.get("/api/podcasts")
def get_podcasts(user_id: str, podcast_type: str = None, ticker: str = None):
    """
    Retrieve saved podcasts for a user.
    Can filter by podcast_type and/or ticker.
    """
    try:
        query = supabase.table("podcasts").select("*").eq("user_id", user_id)
        
        if podcast_type:
            query = query.eq("podcast_type", podcast_type)
        
        if ticker:
            query = query.eq("ticker", ticker)
        
        query = query.order("created_at", desc=True)
        result = query.execute()
        
        return {"podcasts": result.data if result.data else []}
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error retrieving podcasts: {str(e)}")

@app.get("/api/podcasts/{podcast_id}")
def get_podcast(podcast_id: str, user_id: str):
    """
    Retrieve a specific podcast by ID.
    """
    try:
        result = supabase.table("podcasts").select("*").eq("id", podcast_id).eq("user_id", user_id).execute()
        
        if not result.data:
            raise HTTPException(status_code=404, detail="Podcast not found")
        
        podcast = result.data[0]
        
        return PodcastResponse(
            podcastTitle=podcast.get("podcast_title", ""),
            duration=podcast.get("duration", ""),
            script=podcast.get("script", ""),
            keyPoints=podcast.get("key_points", []),
            highlights=podcast.get("highlights", []),
            audioBase64=podcast.get("audio_base64")
        )
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error retrieving podcast: {str(e)}")

@app.delete("/api/podcasts/{podcast_id}")
def delete_podcast(podcast_id: str, user_id: str):
    """
    Delete a podcast by ID.
    """
    try:
        result = supabase.table("podcasts").delete().eq("id", podcast_id).eq("user_id", user_id).execute()
        
        return {"status": "deleted", "id": podcast_id}
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error deleting podcast: {str(e)}")

@app.post("/api/podcasts/save")
async def save_podcast(request: Request):
    """
    Manually save a podcast to the database.
    Accepts podcast data and saves it for the user.
    """
    try:
        body = await request.json()
        user_id = body.get("user_id")
        podcast_type = body.get("podcast_type")  # "single-stock" or "portfolio"
        podcast_title = body.get("podcast_title")
        script = body.get("script")
        audio_base64 = body.get("audio_base64")
        duration = body.get("duration", "")
        
        if not user_id:
            raise HTTPException(status_code=400, detail="user_id is required")
        if not podcast_type:
            raise HTTPException(status_code=400, detail="podcast_type is required")
        if not podcast_title or not script:
            raise HTTPException(status_code=400, detail="podcast_title and script are required")
        
        podcast_data = {
            "user_id": str(user_id),
            "podcast_type": podcast_type,
            "podcast_title": podcast_title,
            "duration": duration,
            "script": script,
            "audio_base64": audio_base64,
        }
        
        # Add type-specific fields
        if podcast_type == "single-stock":
            ticker = body.get("ticker")
            company_name = body.get("company_name")
            key_points = body.get("key_points", [])
            if ticker:
                podcast_data["ticker"] = ticker
            if company_name:
                podcast_data["company_name"] = company_name
            if key_points:
                podcast_data["key_points"] = key_points
        elif podcast_type == "portfolio":
            highlights = body.get("highlights", [])
            week_start = body.get("week_start")
            week_end = body.get("week_end")
            if highlights:
                podcast_data["highlights"] = highlights
            if week_start:
                podcast_data["week_start"] = week_start
            if week_end:
                podcast_data["week_end"] = week_end
        
        print(f"Saving podcast manually - user_id: {user_id}, type: {podcast_type}")
        result = supabase.table("podcasts").insert(podcast_data).execute()
        
        if hasattr(result, 'error') and result.error:
            print(f"✗ Supabase error: {result.error}")
            raise HTTPException(status_code=500, detail=f"Failed to save podcast: {result.error}")
        
        if hasattr(result, 'data') and result.data and len(result.data) > 0:
            podcast_id = result.data[0].get("id")
            print(f"✓ Successfully saved podcast with ID: {podcast_id}")
            return {"status": "saved", "id": podcast_id, "podcast": result.data[0]}
        else:
            raise HTTPException(status_code=500, detail="Failed to save podcast: No data returned")
            
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error saving podcast: {str(e)}")

# PERFORMANCE ENDPOINTS

@app.get("/api/analyst/{user_id}/performance", response_model=PerformanceMetricsResponse)
def get_analyst_performance(user_id: str, background_tasks: BackgroundTasks):
    """
    Get comprehensive performance metrics for an analyst.
    Returns cached data immediately from performance table (fast).
    Triggers background recalculation if cache is stale (>1 hour old).
    """
    try:
        from .performance import get_cached_performance_data, calculate_comprehensive_performance
        
        # Try to get cached data first (reads from performance table - fast)
        cached_data = get_cached_performance_data(user_id)
        
        if cached_data:
            # Return cached data immediately (fast path)
            # Trigger background recalculation if cache is older than 1 hour
            try:
                from .performance import get_cached_performance_summary
                summary = get_cached_performance_summary(user_id)
                if summary and summary.get('last_updated'):
                    from datetime import datetime, timedelta
                    try:
                        last_updated_str = summary['last_updated']
                        if isinstance(last_updated_str, str):
                            last_updated = datetime.fromisoformat(last_updated_str.replace('Z', '+00:00'))
                        else:
                            last_updated = last_updated_str
                        
                        # Make timezone-naive for comparison
                        if last_updated.tzinfo:
                            last_updated = last_updated.replace(tzinfo=None)
                        now = datetime.now().replace(tzinfo=None) if datetime.now().tzinfo else datetime.now()
                        
                        if (now - last_updated).total_seconds() > 3600:  # 1 hour
                            # Cache is stale, trigger recalculation in background
                            background_tasks.add_task(calculate_comprehensive_performance, user_id)
                    except Exception as time_error:
                        # If timestamp parsing fails, trigger update
                        background_tasks.add_task(calculate_comprehensive_performance, user_id)
                else:
                    # No timestamp, trigger recalculation in background
                    background_tasks.add_task(calculate_comprehensive_performance, user_id)
            except Exception as check_error:
                # If check fails, still return cached data but trigger update in background
                background_tasks.add_task(calculate_comprehensive_performance, user_id)
            
            return PerformanceMetricsResponse(**cached_data)
        else:
            # No cache exists, return empty structure and trigger calculation in background
            # Don't block the request - return immediately
            background_tasks.add_task(calculate_comprehensive_performance, user_id)
            
            return PerformanceMetricsResponse(
                summary_metrics={},
                monthly_returns=[],
                yearly_returns=[],
                portfolio_breakdown=[],
                best_trades=[],
                worst_trades=[]
            )
    except Exception as e:
        import traceback
        traceback.print_exc()
        print(f"Error in get_analyst_performance: {e}")
        # Return empty structure instead of error
        return PerformanceMetricsResponse(
            summary_metrics={},
            monthly_returns=[],
            yearly_returns=[],
            portfolio_breakdown=[],
            best_trades=[],
            worst_trades=[]
        )

@app.get("/api/leaderboard/performance")
def get_leaderboard_performance():
    """
    Get leaderboard with performance metrics for all analysts.
    Returns sorted list by alpha or sharpe ratio.
    """
    try:
        # Use the basic performance table (no cache needed)
        res = supabase.table("performance").select("*, profiles(username)").execute()
        
        if not res.data:
            return []
        
        # Sort by alpha_pct descending
        sorted_data = sorted(res.data, key=lambda x: x.get('alpha_pct', 0) or 0, reverse=True)
        return sorted_data
    except Exception as e:
        import traceback
        traceback.print_exc()
        print(f"Error fetching leaderboard performance: {str(e)}")
        # Return empty list instead of raising exception to prevent UI errors
        return []

@app.post("/api/performance/recompute")
def recompute_performance(user_id: str, background_tasks: BackgroundTasks):
    """
    Admin endpoint to manually trigger performance recalculation.
    Accepts user_id as query parameter.
    Runs in background to avoid timeouts.
    """
    try:
        # Run in background
        background_tasks.add_task(calculate_comprehensive_performance, user_id)
        return {"status": "queued", "user_id": user_id, "message": "Performance recalculation queued"}
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error queuing performance recalculation: {str(e)}")

@app.get("/api/performance/monthly-matrix/{user_id}")
def get_monthly_matrix(user_id: str, background_tasks: BackgroundTasks):
    """
    Get monthly returns matrix for a user (2020-2025).
    Returns cached data, triggers background recalculation if needed.
    """
    try:
        from .performance import get_cached_monthly_returns
        
        # Try to get cached data first
        cached_returns = get_cached_monthly_returns(user_id)
        
        if cached_returns and len(cached_returns) > 0:
            # Trigger background recalculation if cache is stale
            try:
                from .performance import get_cached_performance_summary
                summary = get_cached_performance_summary(user_id)
                if summary and summary.get('last_updated'):
                    from datetime import datetime, timedelta
                    last_updated = datetime.fromisoformat(summary['last_updated'].replace('Z', '+00:00'))
                    if datetime.now().replace(tzinfo=last_updated.tzinfo) - last_updated > timedelta(hours=1):
                        background_tasks.add_task(calculate_comprehensive_performance, user_id)
            except:
                pass
            
            return {"monthly_returns": cached_returns}
        else:
            # No cache, try to compute but trigger in background to avoid timeout
            background_tasks.add_task(calculate_comprehensive_performance, user_id)
            return {"monthly_returns": []}
    except Exception as e:
        import traceback
        traceback.print_exc()
        # Return empty array instead of error
        return {"monthly_returns": []}

@app.get("/api/performance/portfolio-allocation/{user_id}")
def get_portfolio_allocation(user_id: str):
    """
    Get current portfolio allocation (weights by ticker) for pie chart.
    """
    try:
        allocation = compute_portfolio_allocation(user_id)
        return {"allocation": allocation}
    except Exception as e:
        import traceback
        traceback.print_exc()
        print(f"Error fetching portfolio allocation: {e}")
        # Return empty allocation instead of raising error
        return {"allocation": []}


@app.get("/api/portfolio/balance/{user_id}")
def get_portfolio_balance_endpoint(user_id: str):
    """Get portfolio balance for a user"""
    try:
        from .portfolio import get_portfolio_balance, update_portfolio_balance
        balance = get_portfolio_balance(user_id)
        # Update balance to ensure it's current
        updated_balance = update_portfolio_balance(user_id)
        return updated_balance if updated_balance else balance
    except Exception as e:
        print(f"Error fetching portfolio balance: {e}")
        return {
            "user_id": user_id,
            "initial_balance": 1000000,
            "current_balance": 1000000,
            "available_cash": 1000000,
            "total_invested": 0
        }


@app.get("/api/portfolio/weights/{user_id}")
def get_portfolio_weights_endpoint(user_id: str):
    """Get current weights from database for all open positions (debug endpoint)"""
    try:
        res = supabase.table("recommendations").select("id, ticker, weight_pct, invested_amount, position_size").eq("user_id", user_id).eq("status", "OPEN").execute()
        open_positions = res.data if res.data else []
        
        weights = {}
        for pos in open_positions:
            weights[str(pos['id'])] = {
                'ticker': pos['ticker'],
                'weight_pct': float(pos.get('weight_pct', 0) or 0),
                'invested_amount': float(pos.get('invested_amount', 0) or 0),
                'position_size': float(pos.get('position_size', 0) or 0)
            }
        
        return {"weights": weights, "count": len(weights)}
    except Exception as e:
        print(f"Error fetching portfolio weights: {e}")
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error: {str(e)}")


@app.put("/api/portfolio/weights/{user_id}")
def update_portfolio_weights_endpoint(user_id: str, weight_updates: Dict[str, float], background_tasks: BackgroundTasks):
    """
    Update portfolio weights for multiple positions.
    weight_updates: {recommendation_id: new_weight_pct}
    """
    try:
        from .portfolio import rebalance_portfolio_with_weights, update_portfolio_balance
        from .performance import calculate_comprehensive_performance
        
        print(f"[API] Bulk weight update for user {user_id}: {weight_updates}")
        
        # Rebalance portfolio with new weights
        balance = rebalance_portfolio_with_weights(user_id, weight_updates)
        
        # Verify weights were saved - read back from database
        verify_res = supabase.table("recommendations").select("id, ticker, weight_pct").eq("user_id", user_id).eq("status", "OPEN").execute()
        saved_weights = {str(pos['id']): float(pos.get('weight_pct', 0) or 0) for pos in (verify_res.data or [])}
        print(f"[API] Verified saved weights after bulk update: {saved_weights}")
        
        # Trigger performance recalculation
        background_tasks.add_task(calculate_comprehensive_performance, user_id)
        
        return {"success": True, "balance": balance, "saved_weights": saved_weights}
    except Exception as e:
        print(f"[API] Error updating portfolio weights: {e}")
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error updating weights: {str(e)}")


@app.post("/api/portfolio/rebalance/{user_id}")
def rebalance_portfolio_endpoint(user_id: str, background_tasks: BackgroundTasks):
    """Trigger portfolio rebalancing (equal weight)"""
    try:
        from .performance import rebalance_portfolio_weights
        from .portfolio import update_portfolio_balance
        from .performance import calculate_comprehensive_performance
        
        # Rebalance to equal weights
        rebalance_portfolio_weights(user_id)
        
        # Update balance
        balance = update_portfolio_balance(user_id)
        
        # Trigger performance recalculation
        background_tasks.add_task(calculate_comprehensive_performance, user_id)
        
        return {"success": True, "balance": balance}
    except Exception as e:
        print(f"Error rebalancing portfolio: {e}")
        raise HTTPException(status_code=500, detail=f"Error rebalancing: {str(e)}")


@app.post("/api/portfolio/rebalance-weights")
def rebalance_weights_endpoint(weight_update: Dict, background_tasks: BackgroundTasks):
    """
    Rebalance weights with auto-adjustment.
    Body: {"user_id": str, "target_recommendation_id": str, "new_weight": float}
    Note: Works with individual recommendations, not aggregated by ticker
    """
    try:
        from .portfolio import get_portfolio_balance, compute_rebalanced_weights, rebalance_portfolio_with_weights
        from .performance import calculate_comprehensive_performance
        
        user_id = weight_update.get('user_id')
        target_rec_id = weight_update.get('target_recommendation_id') or weight_update.get('target_ticker')  # Support both for backward compat
        new_weight = float(weight_update.get('new_weight', 0))
        
        print(f"[API] Rebalance request: user={user_id}, target={target_rec_id}, new_weight={new_weight}")
        
        if not user_id or not target_rec_id:
            raise HTTPException(status_code=400, detail="user_id and target_recommendation_id required")
        
        # Get all OPEN positions (keep individual recommendations separate)
        res = supabase.table("recommendations").select("id, ticker, weight_pct").eq("user_id", user_id).eq("status", "OPEN").execute()
        open_positions = res.data if res.data else []
        
        if not open_positions:
            return {"success": True, "weights": {}, "balance": get_portfolio_balance(user_id)}
        
        # Build weights dict by recommendation ID (not ticker)
        old_weights: Dict[str, float] = {}
        target_id = None
        
        for pos in open_positions:
            rec_id = str(pos['id'])
            weight = float(pos.get('weight_pct', 0) or 0)
            old_weights[rec_id] = weight
            
            # Find target recommendation ID
            if target_rec_id == rec_id or target_rec_id == pos.get('ticker'):
                target_id = rec_id
        
        if not target_id:
            # If not found by ID, try to find by ticker (use first match)
            for pos in open_positions:
                if pos.get('ticker') == target_rec_id:
                    target_id = str(pos['id'])
                    break
        
        if not target_id:
            raise HTTPException(status_code=400, detail=f"Target recommendation not found: {target_rec_id}")
        
        # Compute rebalanced weights
        rebalanced_weights = compute_rebalanced_weights(old_weights, target_id, new_weight)
        print(f"[API] Computed rebalanced weights: {rebalanced_weights}")
        
        # Update portfolio with rebalanced weights
        balance = rebalance_portfolio_with_weights(user_id, rebalanced_weights)
        
        # Verify weights were saved - read back from database
        verify_res = supabase.table("recommendations").select("id, ticker, weight_pct").eq("user_id", user_id).eq("status", "OPEN").execute()
        saved_weights = {str(pos['id']): float(pos.get('weight_pct', 0) or 0) for pos in (verify_res.data or [])}
        print(f"[API] Verified saved weights: {saved_weights}")
        
        # Trigger performance recalculation
        background_tasks.add_task(calculate_comprehensive_performance, user_id)
        
        return {"success": True, "weights": saved_weights, "balance": balance}
    except Exception as e:
        import traceback
        traceback.print_exc()
        print(f"[API] Error rebalancing weights: {e}")
        raise HTTPException(status_code=500, detail=f"Error: {str(e)}")


@app.get("/api/portfolio/preview/{user_id}")
def get_portfolio_preview(user_id: str):
    """Get real-time performance preview with expected metrics using simple historical price calculation"""
    try:
        import yfinance as yf
        import pandas as pd
        import numpy as np
        from datetime import datetime, timedelta, date as dt_date
        
        from .portfolio import get_portfolio_balance, INITIAL_BALANCE
        
        # Get portfolio balance
        balance = get_portfolio_balance(user_id)
        
        # Get all OPEN positions (keep individual recommendations separate, but aggregate weights by ticker for calculation)
        # Use order_by to ensure consistent ordering (this helps avoid cache issues)
        res = supabase.table("recommendations").select("*").eq("user_id", user_id).eq("status", "OPEN").order('entry_date', desc=True).execute()
        open_positions = res.data if res.data else []
        
        print(f"[PREVIEW] Fetched {len(open_positions)} positions for user {user_id}")
        
        if not open_positions:
            return {
                "expected_return": 0.0,
                "expected_volatility": 0.0,
                "expected_sharpe": 0.0,
                "max_drawdown": 0.0,
                "returns_1m": 0.0,
                "returns_3m": 0.0,
                "returns_6m": 0.0,
                "returns_12m": 0.0,
                "contribution": []
            }
        
        # Extract unique tickers and aggregate weights (for calculation only)
        tickers = []
        weights_list = []
        entry_prices = {}
        current_prices = {}
        
        total_weight = sum(float(pos.get('weight_pct', 0) or 0) for pos in open_positions)
        
        # If no weights set, distribute equally
        if total_weight == 0:
            equal_weight = 100.0 / len(open_positions)
            for pos in open_positions:
                ticker = pos['ticker']
                if ticker not in tickers:
                    tickers.append(ticker)
                    weights_list.append(equal_weight)
                    entry_prices[ticker] = float(pos.get('entry_price', 0) or 0)
                    current_prices[ticker] = float(pos.get('current_price', 0) or entry_prices.get(ticker, 0))
                else:
                    # Sum weights for same ticker
                    idx = tickers.index(ticker)
                    weights_list[idx] += equal_weight
        else:
            # Use actual weights - aggregate by ticker
            for pos in open_positions:
                ticker = pos['ticker']
                weight = float(pos.get('weight_pct', 0) or 0)
                if ticker not in tickers:
                    tickers.append(ticker)
                    weights_list.append(weight)
                    entry_prices[ticker] = float(pos.get('entry_price', 0) or 0)
                    current_prices[ticker] = float(pos.get('current_price', 0) or entry_prices.get(ticker, 0))
                else:
                    # Sum weights for same ticker
                    idx = tickers.index(ticker)
                    weights_list[idx] += weight
        
        if not tickers:
            return {
                "expected_return": 0.0,
                "expected_volatility": 0.0,
                "expected_sharpe": 0.0,
                "max_drawdown": 0.0,
                "returns_1m": 0.0,
                "returns_3m": 0.0,
                "returns_6m": 0.0,
                "returns_12m": 0.0,
                "contribution": []
            }
        
        # Normalize weights to sum to 100
        total_weight = sum(weights_list)
        if total_weight > 0:
            weights_list = [w * 100.0 / total_weight for w in weights_list]
        
        # Periods for historical returns
        periods = {
            "1M": 30,
            "3M": 90,
            "6M": 180,
            "12M": 365
        }
        
        # Fetch historical price data for all tickers
        max_days = max(periods.values()) + 10  # Add buffer for weekends
        end_date = dt_date.today()
        start_date = end_date - timedelta(days=max_days)
        
        try:
            # Download historical data
            price_data = yf.download(tickers, start=start_date.strftime("%Y-%m-%d"), end=end_date.strftime("%Y-%m-%d"), progress=False)
            
            if price_data.empty:
                raise Exception("No price data returned")
            
            # Get Adjusted Close prices
            if isinstance(price_data.columns, pd.MultiIndex):
                adj_close = price_data['Adj Close'] if 'Adj Close' in price_data.columns else price_data['Close']
            else:
                # Single ticker case
                adj_close = pd.DataFrame({tickers[0]: price_data['Adj Close'] if 'Adj Close' in price_data.columns else price_data['Close']})
            
            # Forward fill missing values
            adj_close = adj_close.ffill()
            
        except Exception as e:
            print(f"Error fetching historical prices: {e}")
            import traceback
            traceback.print_exc()
            # Fallback: use current prices
            adj_close = pd.DataFrame({ticker: [current_prices.get(ticker, entry_prices.get(ticker, 1.0))] for ticker in tickers})
        
        # Compute period returns
        def compute_period_return(prices, days):
            if len(prices) < days:
                return None
            start_price = prices.iloc[-days] if len(prices) >= days else prices.iloc[0]
            end_price = prices.iloc[-1]
            if pd.isna(start_price) or pd.isna(end_price) or start_price == 0:
                return None
            return (end_price / start_price) - 1
        
        results = {}
        historical_returns = {}
        
        for label, days in periods.items():
            ticker_returns = {}
            
            for i, ticker in enumerate(tickers):
                if ticker in adj_close.columns:
                    ticker_prices = adj_close[ticker].dropna()
                    r = compute_period_return(ticker_prices, days)
                    ticker_returns[ticker] = r if r is not None else 0.0
                else:
                    ticker_returns[ticker] = 0.0
            
            # Portfolio return = sum(weight * return)
            portfolio_return = sum(
                (weights_list[i] / 100.0) * ticker_returns.get(ticker, 0.0)
                for i, ticker in enumerate(tickers)
            )
            
            results[label] = {
                "ticker_returns": ticker_returns,
                "portfolio_return": portfolio_return
            }
            
            historical_returns[f'returns_{label.lower()}'] = portfolio_return * 100
        
        # Compute contribution by asset (using 12M returns)
        contribution = []
        if "12M" in results:
            ticker_returns_12m = results["12M"]["ticker_returns"]
            for i, ticker in enumerate(tickers):
                weight = weights_list[i] / 100.0
                ticker_return = ticker_returns_12m.get(ticker, 0.0)
                contribution_pct = weight * ticker_return * 100
                
                contribution.append({
                    'ticker': ticker,
                    'weight': weights_list[i],
                    'return': ticker_return * 100,
                    'contribution': contribution_pct
                })
        
        # Sort by absolute contribution
        contribution.sort(key=lambda x: abs(x['contribution']), reverse=True)
        
        # Compute simple expected metrics (using 12M return as proxy)
        portfolio_return_12m = results.get("12M", {}).get("portfolio_return", 0.0)
        expected_return = portfolio_return_12m * 100  # Convert to percentage
        
        # Simple volatility estimate (using 1M and 12M returns)
        returns_1m = results.get("1M", {}).get("portfolio_return", 0.0)
        returns_12m = results.get("12M", {}).get("portfolio_return", 0.0)
        
        # Annualized volatility estimate
        if returns_12m != 0:
            # Rough estimate: assume volatility scales with return
            expected_volatility = abs(returns_12m) * 0.3 * 100  # Rough estimate
        else:
            expected_volatility = 0.0
        
        # Simple Sharpe ratio estimate
        risk_free_rate = 0.05  # 5% annual
        if expected_volatility > 0:
            expected_sharpe = (expected_return - risk_free_rate) / expected_volatility * 100
        else:
            expected_sharpe = 0.0
        
        # Calculate max drawdown from portfolio performance series
        max_drawdown = 0.0
        try:
            if len(portfolio_performance) > 1:
                # Convert to cumulative returns
                cumulative_returns = pd.Series([p['value'] for p in portfolio_performance])
                
                # Calculate running max
                running_max = cumulative_returns.cummax()
                
                # Calculate drawdown
                drawdown = (cumulative_returns - running_max) / running_max
                
                # Get maximum drawdown
                max_drawdown = abs(drawdown.min()) * 100 if len(drawdown) > 0 else 0.0
        except Exception as e:
            print(f"Error calculating max drawdown: {e}")
            # Fallback: use worst period return
            period_returns = [results[p].get("portfolio_return", 0.0) for p in periods.keys()]
            max_drawdown = abs(min(period_returns)) * 100 if period_returns else 0.0
        
        # Calculate volatility, sharpe, and drawdown for each period
        period_metrics = {}
        
        # Compute drawdown from portfolio performance time series
        def compute_max_drawdown_from_series(cumulative_returns_series):
            """Calculate max drawdown from a series of cumulative returns (already in percentage)"""
            if len(cumulative_returns_series) < 2:
                return 0.0
            
            try:
                # Convert percentage returns to portfolio values (starting from 100)
                portfolio_values = pd.Series([100.0] * len(cumulative_returns_series))
                for i in range(len(cumulative_returns_series)):
                    # cumulative_returns_series[i] is already a percentage return from start
                    portfolio_values.iloc[i] = 100.0 * (1 + cumulative_returns_series.iloc[i] / 100.0)
                
                # Calculate running max
                running_max = portfolio_values.cummax()
                
                # Calculate drawdown at each point: (current - peak) / peak
                drawdown = (portfolio_values - running_max) / running_max
                
                # Return maximum drawdown as positive percentage
                max_dd = abs(drawdown.min()) * 100 if len(drawdown) > 0 else 0.0
                return max_dd
            except Exception as e:
                print(f"Error in compute_max_drawdown_from_series: {e}")
                import traceback
                traceback.print_exc()
                return 0.0
        
        for label in periods.keys():
            period_return = results[label].get("portfolio_return", 0.0)
            days = periods[label]
            
            # Calculate volatility from daily returns in the period
            period_volatility = 0.0
            period_sharpe = 0.0
            period_drawdown = 0.0
            
            try:
                # Get daily returns for this period from portfolio performance
                if len(portfolio_performance) >= days:
                    period_data = portfolio_performance[-days:]
                    if len(period_data) > 1:
                        # Calculate daily returns
                        daily_returns = []
                        for i in range(1, len(period_data)):
                            prev_value = period_data[i-1]['value']
                            curr_value = period_data[i]['value']
                            if prev_value != 0:
                                daily_return = (curr_value - prev_value) / abs(prev_value) * 100
                                daily_returns.append(daily_return)
                        
                        if len(daily_returns) > 0:
                            returns_series = pd.Series(daily_returns)
                            # Annualized volatility
                            period_volatility = returns_series.std() * np.sqrt(252) if len(returns_series) > 1 else 0.0
                            
                            # Sharpe ratio
                            if period_volatility > 0:
                                mean_return = returns_series.mean() * 252  # Annualized
                                period_sharpe = (mean_return - risk_free_rate) / period_volatility
                            
                            # Max drawdown from cumulative returns
                            cumulative_returns_series = pd.Series([p['value'] for p in period_data])
                            period_drawdown = compute_max_drawdown_from_series(cumulative_returns_series)
            except Exception as e:
                print(f"Error calculating period metrics for {label}: {e}")
                # Fallback to simple estimates
                period_volatility = abs(period_return) * 0.3 * 100 if period_return != 0 else 0.0
                period_sharpe = (period_return * 100 - risk_free_rate) / period_volatility if period_volatility > 0 else 0.0
                period_drawdown = abs(min(period_return, 0)) * 100
            
            period_metrics[f'volatility_{label.lower()}'] = period_volatility
            period_metrics[f'sharpe_{label.lower()}'] = period_sharpe
            period_metrics[f'drawdown_{label.lower()}'] = period_drawdown
        
        # Generate portfolio performance time series (cumulative returns over time)
        portfolio_performance = []
        try:
            # Use 12M data for performance chart
            if "12M" in results and len(adj_close) > 0:
                # Calculate cumulative portfolio returns from start
                start_idx = max(0, len(adj_close) - 252)
                
                for i in range(start_idx, len(adj_close)):
                    date = adj_close.index[i]
                    daily_portfolio_return = 0.0
                    
                    for j, ticker in enumerate(tickers):
                        if ticker in adj_close.columns:
                            ticker_prices = adj_close[ticker].dropna()
                            if len(ticker_prices) > i - start_idx:
                                # Calculate return from start of period
                                start_price = ticker_prices.iloc[0]
                                current_price = ticker_prices.iloc[i - start_idx]
                                if start_price > 0 and not pd.isna(start_price) and not pd.isna(current_price):
                                    ticker_return = (current_price / start_price - 1) * 100
                                    daily_portfolio_return += (weights_list[j] / 100.0) * ticker_return
                    
                    # Format date
                    if hasattr(date, 'strftime'):
                        date_str = date.strftime('%Y-%m-%d')
                    elif hasattr(date, 'date'):
                        date_str = date.date().strftime('%Y-%m-%d')
                    else:
                        date_str = str(date)
                    
                    portfolio_performance.append({
                        'date': date_str,
                        'value': daily_portfolio_return
                    })
        except Exception as e:
            print(f"Error generating portfolio performance: {e}")
            import traceback
            traceback.print_exc()
        
        # Update contribution with invested and current weights
        for item in contribution:
            invested_weight = item['weight']
            current_weight = invested_weight * (1 + item['return'] / 100)
            item['invested_weight'] = invested_weight
            item['current_weight'] = current_weight
        
        return {
            "expected_return": expected_return,
            "expected_volatility": expected_volatility,
            "expected_sharpe": expected_sharpe,
            "max_drawdown": max_drawdown,
            **historical_returns,
            **period_metrics,
            "portfolio_performance": portfolio_performance[-252:] if portfolio_performance else [],  # Last 252 days
            "contribution": contribution
        }
    except Exception as e:
        print(f"Error getting portfolio preview: {e}")
        import traceback
        traceback.print_exc()
        return {
            "expected_return": 0.0,
            "expected_volatility": 0.0,
            "expected_sharpe": 0.0,
            "max_drawdown": 0.0,
            "returns_1m": 0.0,
            "returns_3m": 0.0,
            "returns_6m": 0.0,
            "returns_12m": 0.0,
            "contribution": []
        }


@app.get("/api/portfolio/contribution/{user_id}")
def get_portfolio_contribution(user_id: str):
    """Get contribution by asset"""
    try:
        from .portfolio import get_portfolio_balance, compute_paper_positions, compute_contribution_by_asset
        from .market import get_current_price
        
        balance = get_portfolio_balance(user_id)
        capital = float(balance.get('initial_balance', INITIAL_BALANCE))
        
        res = supabase.table("recommendations").select("*").eq("user_id", user_id).eq("status", "OPEN").execute()
        open_positions = res.data if res.data else []
        
        weights = {}
        entry_prices = {}
        current_prices = {}
        
        for pos in open_positions:
            ticker = pos['ticker']
            weights[ticker] = float(pos.get('weight_pct', 0) or 0)
            entry_prices[ticker] = float(pos.get('entry_price', 0) or 0)
            current_prices[ticker] = float(pos.get('current_price', 0) or entry_prices[ticker])
        
        positions = compute_paper_positions(weights, capital, entry_prices)
        
        returns_by_ticker = {}
        for ticker in weights.keys():
            entry = entry_prices.get(ticker, 0)
            current = current_prices.get(ticker, entry)
            if entry > 0:
                returns_by_ticker[ticker] = ((current / entry) - 1) * 100
        
        contribution = compute_contribution_by_asset(positions, returns_by_ticker)
        
        return {"contribution": contribution}
    except Exception as e:
        print(f"Error getting contribution: {e}")
        return {"contribution": []}


# ============================================================================
# Price Update Functions
# ============================================================================

def update_all_current_prices():
    """
    Update current_price for all OPEN and WATCHLIST recommendations.
    This function is called by the cron job and can also be triggered manually.
    """
    try:
        print(f"[{datetime.now().isoformat()}] Starting price update for all recommendations...")
        
        # Get all unique tickers from OPEN and WATCHLIST recommendations
        open_recs = supabase.table("recommendations").select("ticker").eq("status", "OPEN").execute()
        watchlist_recs = supabase.table("recommendations").select("ticker").eq("status", "WATCHLIST").execute()
        
        all_recs = (open_recs.data or []) + (watchlist_recs.data or [])
        
        if not all_recs:
            print("No recommendations to update")
            return {"updated": 0, "errors": 0}
        
        # Get unique tickers
        unique_tickers = list(set([rec['ticker'] for rec in all_recs]))
        print(f"Found {len(unique_tickers)} unique tickers to update")
        
        updated_count = 0
        error_count = 0
        
        # Update prices for each ticker
        for ticker in unique_tickers:
            try:
                price = get_current_price(ticker)
                if price is not None and price > 0:
                    try:
                        # First, check how many recommendations exist for this ticker (with retry)
                        from app.performance import retry_supabase_operation
                        
                        def fetch_open_check():
                            return supabase.table("recommendations").select("id").eq("ticker", ticker).eq("status", "OPEN").execute()
                        def fetch_watchlist_check():
                            return supabase.table("recommendations").select("id").eq("ticker", ticker).eq("status", "WATCHLIST").execute()
                        
                        open_check = retry_supabase_operation(fetch_open_check)
                        watchlist_check = retry_supabase_operation(fetch_watchlist_check)
                        
                        if open_check is None or watchlist_check is None:
                            # Skip this ticker if we can't fetch recommendations
                            continue
                        
                        total_to_update = len(open_check.data or []) + len(watchlist_check.data or [])
                        
                        if total_to_update == 0:
                            print(f"  No recommendations found to update for {ticker} (checked: OPEN={len(open_check.data or [])}, WATCHLIST={len(watchlist_check.data or [])})")
                        else:
                            # Update records by individual ID to bypass RLS issues
                            open_updated = 0
                            open_ids = [r['id'] for r in (open_check.data or [])]
                            
                            for rec_id in open_ids:
                                try:
                                    # Use retry logic for updates
                                    def update_rec():
                                        return supabase.table("recommendations").update({
                                            "current_price": price
                                        }).eq("id", rec_id).execute()
                                    
                                    result = retry_supabase_operation(update_rec)
                                    if result is None:
                                        continue
                                    
                                    # Verify immediately (with retry)
                                    def verify_rec():
                                        return supabase.table("recommendations").select("current_price").eq("id", rec_id).execute()
                                    
                                    verify = retry_supabase_operation(verify_rec)
                                    if verify and verify.data and verify.data[0].get('current_price'):
                                        db_price = float(verify.data[0].get('current_price'))
                                        if abs(db_price - price) < 0.01:
                                            open_updated += 1
                                except Exception as e:
                                    # Only log non-transient errors
                                    error_str = str(e)
                                    if '[Errno 35]' not in error_str:
                                        print(f"  ✗ Error updating record {rec_id[:8]}: {type(e).__name__}")
                            
                            watchlist_updated = 0
                            watchlist_ids = [r['id'] for r in (watchlist_check.data or [])]
                            
                            for rec_id in watchlist_ids:
                                try:
                                    # Use retry logic for updates
                                    def update_rec():
                                        return supabase.table("recommendations").update({
                                            "current_price": price
                                        }).eq("id", rec_id).execute()
                                    
                                    result = retry_supabase_operation(update_rec)
                                    if result is None:
                                        continue
                                    
                                    # Verify immediately (with retry)
                                    def verify_rec():
                                        return supabase.table("recommendations").select("current_price").eq("id", rec_id).execute()
                                    
                                    verify = retry_supabase_operation(verify_rec)
                                    if verify and verify.data and verify.data[0].get('current_price'):
                                        db_price = float(verify.data[0].get('current_price'))
                                        if abs(db_price - price) < 0.01:
                                            watchlist_updated += 1
                                except Exception as e:
                                    # Only log non-transient errors
                                    error_str = str(e)
                                    if '[Errno 35]' not in error_str:
                                        print(f"  ✗ Error updating record {rec_id[:8]}: {type(e).__name__}")
                            
                            total_updated = open_updated + watchlist_updated
                            if total_updated > 0:
                                updated_count += total_updated
                                print(f"✓ Updated {total_updated} recommendations for {ticker} with price {price} (OPEN: {open_updated}, WATCHLIST: {watchlist_updated})")
                            else:
                                print(f"⚠ No recommendations were updated for {ticker} despite finding {total_to_update} records")
                                # Debug: show what the current prices are
                                debug = supabase.table("recommendations").select("id, current_price, status").eq("ticker", ticker).limit(5).execute()
                                if debug.data:
                                    print(f"  Debug - Current prices in DB: {[(r.get('id')[:8] if r.get('id') else 'N/A', r.get('current_price'), r.get('status')) for r in debug.data]}")
                    except Exception as db_error:
                        print(f"✗ Database error updating {ticker}: {db_error}")
                        error_count += 1
                else:
                    print(f"✗ Could not fetch valid price for {ticker} (got: {price})")
                    error_count += 1
            except Exception as e:
                # Only log errors that aren't transient network issues
                error_str = str(e)
                if '[Errno 35]' not in error_str and 'Resource temporarily unavailable' not in error_str:
                    print(f"✗ Error fetching price for {ticker}: {e}")
                # Don't count transient network errors as failures
                if '[Errno 35]' not in error_str:
                    error_count += 1
                # Continue to next ticker even if this one fails
                continue
        
        print(f"[{datetime.now().isoformat()}] Price update completed. Updated: {updated_count}, Errors: {error_count}")
        return {"updated": updated_count, "errors": error_count, "tickers_processed": len(unique_tickers)}
    except Exception as e:
        print(f"Error in update_all_current_prices: {e}")
        return {"updated": 0, "errors": 1, "error_message": str(e)}


@app.get("/api/portfolio/rolling-returns")
def get_rolling_portfolio_returns(
    user_id: str,
    range: str = "DAY"
):
    """
    Get rolling portfolio returns for a user.
    
    Args:
        user_id: User ID (Clerk ID or Supabase UUID)
        range: 'DAY', 'WEEK', or 'MONTH'
    
    Returns:
        Dictionary with points, cumulative, and meta
    """
    from app.portfolio_returns import compute_rolling_portfolio_returns
    from app.performance import get_supabase_user_id, retry_supabase_operation
    from app.db import supabase
    
    # Validate range
    if range not in ['DAY', 'WEEK', 'MONTH']:
        return JSONResponse(
            status_code=400,
            content={"error": "Invalid range. Must be DAY, WEEK, or MONTH"}
        )
    
    try:
        # Convert Clerk user ID to Supabase UUID if needed
        supabase_user_id = get_supabase_user_id(user_id)
        if not supabase_user_id:
            print(f"Error: Could not find Supabase UUID for user_id: {user_id}")
            # Return 200 with error in body to avoid CORS issues, frontend will handle gracefully
            return JSONResponse(
                status_code=200,
                content={
                    "error": f"User not found. Please ensure your account is synced with Supabase.",
                    "points": [],
                    "cumulative": [],
                    "meta": {
                        "window_days": 1 if range == "DAY" else (7 if range == "WEEK" else 30),
                        "start_date": None,
                        "end_date": datetime.now().isoformat(),
                        "method_used": "equal_weight",
                        "missing_symbols": []
                    }
                }
            )
        
        # Fetch user's recommendations with retry logic
        # Include both OPEN and CLOSED recommendations with entry_date (for historical tracking)
        # WATCHLIST items are excluded as they don't have entry_date
        def fetch_recommendations():
            return supabase.table("recommendations").select("*").eq("user_id", supabase_user_id).in_("status", ["OPEN", "CLOSED"]).not_.is_("entry_date", "null").order("entry_date", desc=False).execute()
        
        response = retry_supabase_operation(fetch_recommendations)
        if response is None:
            print(f"Error: Failed to fetch recommendations after retries for user {user_id}")
            return {
                "points": [],
                "cumulative": [],
                "meta": {
                    "window_days": 1 if range == "DAY" else (7 if range == "WEEK" else 30),
                    "start_date": None,
                    "end_date": datetime.now().isoformat(),
                    "method_used": "equal_weight",
                    "missing_symbols": []
                }
            }
        
        recommendations_data = response.data if response.data else []
        
        if not recommendations_data:
            return {
                "points": [],
                "cumulative": [],
                "meta": {
                    "window_days": 1 if range == "DAY" else (7 if range == "WEEK" else 30),
                    "start_date": None,
                    "end_date": datetime.now().isoformat(),
                    "method_used": "equal_weight",
                    "missing_symbols": []
                }
            }
        
        # Compute rolling returns
        try:
            result = compute_rolling_portfolio_returns(recommendations_data, range_type=range)
            return result
        except Exception as compute_error:
            print(f"Error in compute_rolling_portfolio_returns: {compute_error}")
            import traceback
            traceback.print_exc()
            # Return empty result instead of crashing
            return {
                "points": [],
                "cumulative": [],
                "meta": {
                    "window_days": 1 if range == "DAY" else (7 if range == "WEEK" else 30),
                    "start_date": None,
                    "end_date": datetime.now().isoformat(),
                    "method_used": "equal_weight",
                    "missing_symbols": []
                }
            }
        
    except Exception as e:
        print(f"Error computing rolling returns: {e}")
        import traceback
        traceback.print_exc()
        # Return JSONResponse with CORS headers instead of raising HTTPException
        return JSONResponse(
            status_code=500,
            content={
                "error": str(e),
                "points": [],
                "cumulative": [],
                "meta": {
                    "window_days": 1 if range == "DAY" else (7 if range == "WEEK" else 30),
                    "start_date": None,
                    "end_date": datetime.now().isoformat(),
                    "method_used": "equal_weight",
                    "missing_symbols": []
                }
            }
        )


# ============================================================================
# PAPER TRADING PORTFOLIO ENDPOINTS
# ============================================================================

def determine_market_from_symbol(symbol: str) -> str:
    """Determine market (US or IN) from symbol suffix."""
    if symbol.endswith('.NS') or symbol.endswith('.BO'):
        return 'IN'
    return 'US'

def get_execution_price(symbol: str):
    """Get price for trade execution with source tracking."""
    try:
        price = get_current_price(symbol)
        if price and price > 0:
            return (price, 'realtime')
    except:
        pass
    
    # Fallback: last close
    try:
        hist = get_stock_history_data(symbol, period="5d", interval="1d")
        if hist and len(hist) > 0:
            last_close = hist[-1].get('close')
            if last_close and last_close > 0:
                return (last_close, 'close')
    except:
        pass
    
    raise ValueError(f"Unable to get price for {symbol}")


@app.get("/api/portfolio")
def get_portfolio(request: Request, user_id: str = Query(...)):
    """
    Get user's portfolio(s) with computed values.
    Returns all portfolios (US and IN) for the user.
    """
    try:
        # Get Supabase user ID from clerk mapping
        mapping_res = supabase.table("clerk_user_mapping").select("supabase_user_id").eq("clerk_user_id", user_id).execute()
        if not mapping_res.data or len(mapping_res.data) == 0:
            return JSONResponse(
                status_code=404,
                content={"error": "User not found"},
                headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
            )
        
        supabase_user_id = mapping_res.data[0]['supabase_user_id']
        
        # Get all portfolios for this user
        portfolios_res = supabase.table("portfolios").select("*").eq("user_id", supabase_user_id).execute()
        portfolios = portfolios_res.data if portfolios_res.data else []
        
        result = []
        for portfolio in portfolios:
            portfolio_id = portfolio['id']
            
            # Get positions for this portfolio
            positions_res = supabase.table("portfolio_positions").select("*").eq("portfolio_id", portfolio_id).gt("quantity", 0).execute()
            positions = positions_res.data if positions_res.data else []
            
            # Calculate positions value and unrealized P&L
            positions_value = 0
            unrealized_pnl = 0
            realized_pnl = 0
            
            for pos in positions:
                symbol = pos['symbol']
                qty = float(pos['quantity'])
                avg_cost = float(pos['avg_cost'])
                realized_pnl += float(pos.get('realized_pnl', 0))
                
                # Try to get current price
                try:
                    current_price = get_current_price(symbol)
                    if current_price and current_price > 0:
                        pos_value = qty * current_price
                        positions_value += pos_value
                        unrealized_pnl += (current_price - avg_cost) * qty
                    else:
                        # Use avg_cost as fallback
                        positions_value += qty * avg_cost
                except:
                    positions_value += qty * avg_cost
            
            cash_balance = float(portfolio['cash_balance'])
            nav = cash_balance + positions_value
            
            result.append({
                'id': portfolio['id'],
                'market': portfolio['market'],
                'base_currency': portfolio['base_currency'],
                'initial_capital': float(portfolio['initial_capital']),
                'cash_balance': cash_balance,
                'positions_value': positions_value,
                'nav': nav,
                'unrealized_pnl': unrealized_pnl,
                'realized_pnl': realized_pnl,
                'created_at': portfolio['created_at'],
                'updated_at': portfolio['updated_at']
            })
        
        return {'portfolios': result}
        
    except Exception as e:
        print(f"Error getting portfolio: {e}")
        traceback.print_exc()
        return JSONResponse(
            status_code=500,
            content={"error": str(e)},
            headers={"Access-Control-Allow-Origin": request.headers.get("origin", "*")}
        )


@app.get("/api/portfolio/{portfolio_id}/positions")
def get_portfolio_positions(request: Request, portfolio_id: str, user_id: str = Query(...)):
    """Get positions for a specific portfolio with current prices."""
    try:
        # Verify ownership
        mapping_res = supabase.table("clerk_user_mapping").select("supabase_user_id").eq("clerk_user_id", user_id).execute()
        if not mapping_res.data:
            return JSONResponse(status_code=404, content={"error": "User not found"})
        
        supabase_user_id = mapping_res.data[0]['supabase_user_id']
        
        # Verify portfolio belongs to user
        portfolio_res = supabase.table("portfolios").select("*").eq("id", portfolio_id).eq("user_id", supabase_user_id).execute()
        if not portfolio_res.data:
            return JSONResponse(status_code=403, content={"error": "Portfolio not found or access denied"})
        
        # Get positions
        positions_res = supabase.table("portfolio_positions").select("*").eq("portfolio_id", portfolio_id).execute()
        positions = positions_res.data if positions_res.data else []
        
        result = []
        for pos in positions:
            symbol = pos['symbol']
            qty = float(pos['quantity'])
            avg_cost = float(pos['avg_cost'])
            
            # Get current price
            current_price = None
            try:
                current_price = get_current_price(symbol)
            except:
                pass
            
            if not current_price or current_price <= 0:
                current_price = avg_cost
            
            market_value = qty * current_price
            unrealized_pnl = (current_price - avg_cost) * qty
            unrealized_pnl_pct = ((current_price / avg_cost) - 1) * 100 if avg_cost > 0 else 0
            
            result.append({
                'id': pos['id'],
                'symbol': symbol,
                'exchange': pos.get('exchange'),
                'quantity': qty,
                'avg_cost': avg_cost,
                'current_price': current_price,
                'market_value': market_value,
                'unrealized_pnl': unrealized_pnl,
                'unrealized_pnl_pct': unrealized_pnl_pct,
                'realized_pnl': float(pos.get('realized_pnl', 0)),
                'updated_at': pos['updated_at']
            })
        
        return {'positions': result}
        
    except Exception as e:
        print(f"Error getting positions: {e}")
        traceback.print_exc()
        return JSONResponse(status_code=500, content={"error": str(e)})


@app.get("/api/portfolio/{portfolio_id}/trades")
def get_portfolio_trades(request: Request, portfolio_id: str, user_id: str = Query(...), limit: int = 50):
    """Get trade history for a portfolio."""
    try:
        # Verify ownership
        mapping_res = supabase.table("clerk_user_mapping").select("supabase_user_id").eq("clerk_user_id", user_id).execute()
        if not mapping_res.data:
            return JSONResponse(status_code=404, content={"error": "User not found"})
        
        supabase_user_id = mapping_res.data[0]['supabase_user_id']
        
        # Verify portfolio belongs to user
        portfolio_res = supabase.table("portfolios").select("*").eq("id", portfolio_id).eq("user_id", supabase_user_id).execute()
        if not portfolio_res.data:
            return JSONResponse(status_code=403, content={"error": "Portfolio not found or access denied"})
        
        # Get trades
        trades_res = supabase.table("portfolio_trades").select("*").eq("portfolio_id", portfolio_id).order("executed_at", desc=True).limit(limit).execute()
        trades = trades_res.data if trades_res.data else []
        
        return {'trades': trades}
        
    except Exception as e:
        print(f"Error getting trades: {e}")
        traceback.print_exc()
        return JSONResponse(status_code=500, content={"error": str(e)})


@app.get("/api/portfolio/{portfolio_id}/snapshots")
def get_portfolio_snapshots(request: Request, portfolio_id: str, user_id: str = Query(...), days: int = 365):
    """Get daily NAV snapshots for a portfolio."""
    try:
        # Verify ownership
        mapping_res = supabase.table("clerk_user_mapping").select("supabase_user_id").eq("clerk_user_id", user_id).execute()
        if not mapping_res.data:
            return JSONResponse(status_code=404, content={"error": "User not found"})
        
        supabase_user_id = mapping_res.data[0]['supabase_user_id']
        
        # Verify portfolio belongs to user
        portfolio_res = supabase.table("portfolios").select("*").eq("id", portfolio_id).eq("user_id", supabase_user_id).execute()
        if not portfolio_res.data:
            return JSONResponse(status_code=403, content={"error": "Portfolio not found or access denied"})
        
        # Get snapshots
        snapshots_res = supabase.table("portfolio_daily_snapshots").select("*").eq("portfolio_id", portfolio_id).order("snapshot_date", desc=True).limit(days).execute()
        snapshots = snapshots_res.data if snapshots_res.data else []
        
        # Reverse to get chronological order
        snapshots.reverse()
        
        return {'snapshots': snapshots}
        
    except Exception as e:
        print(f"Error getting snapshots: {e}")
        traceback.print_exc()
        return JSONResponse(status_code=500, content={"error": str(e)})


@app.post("/api/portfolio/buy")
async def execute_portfolio_buy(request: Request):
    """
    Execute a buy trade in the portfolio.
    Automatically creates portfolio if it doesn't exist.
    If 'price' is provided in the request, use that instead of fetching current market price.
    """
    try:
        body = await request.json()
        user_id = body.get('user_id')
        symbol = body.get('symbol')
        quantity = body.get('quantity')
        recommendation_id = body.get('recommendation_id')
        provided_price = body.get('price')  # Optional: use entry price instead of market price
        
        if not user_id:
            return JSONResponse(status_code=400, content={"error": "user_id is required"})
        if not symbol:
            return JSONResponse(status_code=400, content={"error": "symbol is required"})
        if not quantity or quantity <= 0:
            return JSONResponse(status_code=400, content={"error": "quantity must be positive"})
        
        # Get Supabase user ID
        mapping_res = supabase.table("clerk_user_mapping").select("supabase_user_id").eq("clerk_user_id", user_id).execute()
        if not mapping_res.data:
            return JSONResponse(status_code=404, content={"error": "User not found"})
        
        supabase_user_id = mapping_res.data[0]['supabase_user_id']
        
        # Determine market from symbol
        market = body.get('market') or determine_market_from_symbol(symbol)
        
        # Get or create portfolio
        portfolio_result = supabase.rpc('create_or_get_portfolio', {
            'p_user_id': supabase_user_id,
            'p_market': market
        }).execute()
        
        if not portfolio_result.data:
            return JSONResponse(status_code=500, content={"error": "Failed to get/create portfolio"})
        
        portfolio = portfolio_result.data
        portfolio_id = portfolio['id']
        
        # Use provided price (entry price) if available, otherwise fetch current market price
        if provided_price and provided_price > 0:
            price = float(provided_price)
            price_source = 'entry_price'
            print(f"[BUY] Using provided entry price: {price} for {symbol}")
        else:
            # Get execution price from market
            try:
                price, price_source = get_execution_price(symbol)
            except ValueError as e:
                return JSONResponse(status_code=400, content={"error": str(e)})
        
        # Execute buy via RPC
        buy_result = supabase.rpc('execute_buy', {
            'p_portfolio_id': portfolio_id,
            'p_symbol': symbol,
            'p_quantity': quantity,
            'p_price': price,
            'p_price_source': price_source,
            'p_recommendation_id': recommendation_id
        }).execute()
        
        if not buy_result.data:
            return JSONResponse(status_code=500, content={"error": "Failed to execute buy"})
        
        result = buy_result.data
        if isinstance(result, dict) and result.get('success') == False:
            return JSONResponse(status_code=400, content={"error": result.get('error', 'Buy failed')})
        
        return result
        
    except Exception as e:
        print(f"Error executing buy: {e}")
        traceback.print_exc()
        error_msg = str(e)
        # Parse Postgres errors
        if 'Insufficient cash' in error_msg:
            return JSONResponse(status_code=400, content={"error": error_msg})
        return JSONResponse(status_code=500, content={"error": error_msg})


@app.post("/api/portfolio/sell")
async def execute_portfolio_sell(request: Request):
    """Execute a sell trade in the portfolio and close recommendation if position is fully closed."""
    try:
        body = await request.json()
        user_id = body.get('user_id')
        symbol = body.get('symbol')
        quantity = body.get('quantity')
        
        if not user_id:
            return JSONResponse(status_code=400, content={"error": "user_id is required"})
        if not symbol:
            return JSONResponse(status_code=400, content={"error": "symbol is required"})
        if not quantity or quantity <= 0:
            return JSONResponse(status_code=400, content={"error": "quantity must be positive"})
        
        # Get Supabase user ID
        mapping_res = supabase.table("clerk_user_mapping").select("supabase_user_id").eq("clerk_user_id", user_id).execute()
        if not mapping_res.data:
            return JSONResponse(status_code=404, content={"error": "User not found"})
        
        supabase_user_id = mapping_res.data[0]['supabase_user_id']
        
        # Determine market from symbol
        market = determine_market_from_symbol(symbol)
        
        # Get portfolio
        portfolio_res = supabase.table("portfolios").select("*").eq("user_id", supabase_user_id).eq("market", market).execute()
        if not portfolio_res.data:
            return JSONResponse(status_code=404, content={"error": f"No portfolio found for market {market}"})
        
        portfolio_id = portfolio_res.data[0]['id']
        
        # Get execution price
        try:
            price, price_source = get_execution_price(symbol)
        except ValueError as e:
            return JSONResponse(status_code=400, content={"error": str(e)})
        
        # Execute sell via RPC
        sell_result = supabase.rpc('execute_sell', {
            'p_portfolio_id': portfolio_id,
            'p_symbol': symbol,
            'p_quantity': quantity,
            'p_price': price,
            'p_price_source': price_source
        }).execute()
        
        if not sell_result.data:
            return JSONResponse(status_code=500, content={"error": "Failed to execute sell"})
        
        result = sell_result.data
        if isinstance(result, dict) and result.get('success') == False:
            return JSONResponse(status_code=400, content={"error": result.get('error', 'Sell failed')})
        
        # Check if position is now fully closed (quantity = 0)
        # If so, close any OPEN recommendations for this symbol
        position_res = supabase.table("portfolio_positions").select("quantity").eq("portfolio_id", portfolio_id).eq("symbol", symbol).execute()
        
        position_closed = False
        if position_res.data:
            remaining_qty = float(position_res.data[0].get('quantity', 0))
            if remaining_qty <= 0:
                position_closed = True
        else:
            # Position doesn't exist anymore - it's closed
            position_closed = True
        
        if position_closed:
            # Close all OPEN recommendations for this user/symbol
            try:
                recs_res = supabase.table("recommendations").select("id").eq("user_id", supabase_user_id).eq("ticker", symbol).eq("status", "OPEN").execute()
                
                if recs_res.data:
                    for rec in recs_res.data:
                        supabase.table("recommendations").update({
                            "status": "CLOSED",
                            "exit_date": datetime.utcnow().isoformat(),
                            "exit_price": price,
                            "sell_price": price
                        }).eq("id", rec['id']).execute()
                        print(f"[SELL] Closed recommendation {rec['id']} for {symbol}")
            except Exception as close_err:
                print(f"[SELL] Warning: Could not close recommendations: {close_err}")
                # Don't fail the sell if recommendation close fails
        
        # Add position_closed to result
        if isinstance(result, dict):
            result['position_closed'] = position_closed
        
        return result
        
    except Exception as e:
        print(f"Error executing sell: {e}")
        traceback.print_exc()
        error_msg = str(e)
        # Parse Postgres errors
        if 'No position' in error_msg or 'Cannot sell' in error_msg:
            return JSONResponse(status_code=400, content={"error": error_msg})
        return JSONResponse(status_code=500, content={"error": error_msg})


@app.post("/api/portfolio/short-sell")
async def execute_portfolio_short_sell(request: Request):
    """
    Execute a short sell trade - sell shares you don't own.
    Creates a negative position (short) and increases cash.
    """
    try:
        body = await request.json()
        user_id = body.get('user_id')
        symbol = body.get('symbol')
        quantity = body.get('quantity')
        recommendation_id = body.get('recommendation_id')
        provided_price = body.get('price')
        
        if not user_id:
            return JSONResponse(status_code=400, content={"error": "user_id is required"})
        if not symbol:
            return JSONResponse(status_code=400, content={"error": "symbol is required"})
        if not quantity or quantity <= 0:
            return JSONResponse(status_code=400, content={"error": "quantity must be positive"})
        
        # Get Supabase user ID
        mapping_res = supabase.table("clerk_user_mapping").select("supabase_user_id").eq("clerk_user_id", user_id).execute()
        if not mapping_res.data:
            return JSONResponse(status_code=404, content={"error": "User not found"})
        
        supabase_user_id = mapping_res.data[0]['supabase_user_id']
        
        # Determine market
        market = body.get('market')
        if not market:
            market = 'IN' if '.NS' in symbol or '.BO' in symbol else 'US'
        
        # Get or create portfolio
        portfolio_result = supabase.rpc('create_or_get_portfolio', {
            'p_user_id': supabase_user_id,
            'p_market': market
        }).execute()
        
        if not portfolio_result.data:
            return JSONResponse(status_code=500, content={"error": "Failed to get/create portfolio"})
        
        portfolio = portfolio_result.data
        portfolio_id = portfolio['id']
        
        # Use provided price or fetch current price
        if provided_price and provided_price > 0:
            price = float(provided_price)
            price_source = 'entry_price'
            print(f"[SHORT SELL] Using provided entry price: {price} for {symbol}")
        else:
            price = get_current_price(symbol)
            if not price:
                return JSONResponse(status_code=400, content={"error": f"Cannot get current price for {symbol}"})
            price_source = 'realtime'
        
        notional = price * quantity
        
        # Record the short sell trade (SELL side)
        # Note: 'notional' is a generated column, so we don't include it
        trade_data = {
            'portfolio_id': portfolio_id,
            'side': 'SELL',
            'symbol': symbol,
            'quantity': quantity,
            'price': price,
            'price_source': price_source,
            'recommendation_id': recommendation_id
        }
        
        trade_res = supabase.table("portfolio_trades").insert(trade_data).execute()
        
        # Update cash (increase for short sell)
        new_cash = float(portfolio['cash_balance']) + notional
        supabase.table("portfolios").update({'cash_balance': new_cash}).eq('id', portfolio_id).execute()
        
        # Update or create position (negative quantity for short)
        position_res = supabase.table("portfolio_positions").select("*").eq("portfolio_id", portfolio_id).eq("symbol", symbol).execute()
        
        if position_res.data and len(position_res.data) > 0:
            # Existing position - update
            pos = position_res.data[0]
            current_qty = float(pos['quantity'])
            current_cost = float(pos.get('avg_cost', 0)) * abs(current_qty) if current_qty != 0 else 0
            
            new_qty = current_qty - quantity  # Subtract for short
            new_cost = current_cost + notional
            new_avg_cost = new_cost / abs(new_qty) if new_qty != 0 else price
            
            supabase.table("portfolio_positions").update({
                'quantity': new_qty,
                'avg_cost': new_avg_cost,
                'updated_at': datetime.utcnow().isoformat()
            }).eq('id', pos['id']).execute()
        else:
            # New short position
            supabase.table("portfolio_positions").insert({
                'portfolio_id': portfolio_id,
                'symbol': symbol,
                'quantity': -quantity,  # Negative for short
                'avg_cost': price,
                'realized_pnl': 0
            }).execute()
        
        return {
            'success': True,
            'trade_id': trade_res.data[0]['id'] if trade_res.data else None,
            'symbol': symbol,
            'quantity': quantity,
            'price': price,
            'notional': notional,
            'cash_proceeds': notional,
            'new_cash_balance': new_cash,
            'trade_type': 'SHORT_SELL'
        }
        
    except Exception as e:
        print(f"Error executing short sell: {e}")
        traceback.print_exc()
        return JSONResponse(status_code=500, content={"error": str(e)})


@app.post("/api/portfolio/buy-to-cover")
async def execute_portfolio_buy_to_cover(request: Request):
    """
    Buy to cover a short position - buy back shares to close a short.
    """
    try:
        body = await request.json()
        user_id = body.get('user_id')
        symbol = body.get('symbol')
        quantity = body.get('quantity')
        
        if not user_id:
            return JSONResponse(status_code=400, content={"error": "user_id is required"})
        if not symbol:
            return JSONResponse(status_code=400, content={"error": "symbol is required"})
        if not quantity or quantity <= 0:
            return JSONResponse(status_code=400, content={"error": "quantity must be positive"})
        
        # Get Supabase user ID
        mapping_res = supabase.table("clerk_user_mapping").select("supabase_user_id").eq("clerk_user_id", user_id).execute()
        if not mapping_res.data:
            return JSONResponse(status_code=404, content={"error": "User not found"})
        
        supabase_user_id = mapping_res.data[0]['supabase_user_id']
        
        # Determine market
        market = 'IN' if '.NS' in symbol or '.BO' in symbol else 'US'
        
        # Get portfolio
        portfolio_res = supabase.table("portfolios").select("*").eq("user_id", supabase_user_id).eq("market", market).execute()
        if not portfolio_res.data:
            return JSONResponse(status_code=404, content={"error": "Portfolio not found"})
        
        portfolio = portfolio_res.data[0]
        portfolio_id = portfolio['id']
        
        # Get current position
        position_res = supabase.table("portfolio_positions").select("*").eq("portfolio_id", portfolio_id).eq("symbol", symbol).execute()
        if not position_res.data:
            return JSONResponse(status_code=400, content={"error": f"No short position found for {symbol}"})
        
        pos = position_res.data[0]
        current_qty = float(pos['quantity'])
        
        if current_qty >= 0:
            return JSONResponse(status_code=400, content={"error": f"No short position to cover for {symbol}"})
        
        if quantity > abs(current_qty):
            return JSONResponse(status_code=400, content={"error": f"Cannot cover more than short position: {abs(current_qty)}"})
        
        # Get current price
        price = get_current_price(symbol)
        if not price:
            return JSONResponse(status_code=400, content={"error": f"Cannot get current price for {symbol}"})
        
        notional = price * quantity
        
        # Check if we have enough cash
        cash_balance = float(portfolio['cash_balance'])
        if notional > cash_balance:
            return JSONResponse(status_code=400, content={"error": f"Insufficient cash to cover. Need {notional}, have {cash_balance}"})
        
        # Calculate realized P&L
        # Short P&L = (sell price - buy price) * quantity = (avg_cost - current_price) * quantity
        avg_cost = float(pos['avg_cost'])
        realized_pnl = (avg_cost - price) * quantity  # Positive if price went down
        
        # Record the buy-to-cover trade (BUY side)
        # Note: 'notional' is a generated column, so we don't include it
        trade_data = {
            'portfolio_id': portfolio_id,
            'side': 'BUY',
            'symbol': symbol,
            'quantity': quantity,
            'price': price,
            'price_source': 'realtime',
            'realized_pnl': realized_pnl
        }
        
        trade_res = supabase.table("portfolio_trades").insert(trade_data).execute()
        
        # Update cash (decrease)
        new_cash = cash_balance - notional
        supabase.table("portfolios").update({'cash_balance': new_cash}).eq('id', portfolio_id).execute()
        
        # Update position
        new_qty = current_qty + quantity  # Add back to short position
        total_realized = float(pos.get('realized_pnl', 0)) + realized_pnl
        
        position_closed = (new_qty == 0)
        
        if position_closed:
            # Position fully covered - can keep record or delete
            supabase.table("portfolio_positions").update({
                'quantity': 0,
                'realized_pnl': total_realized,
                'updated_at': datetime.utcnow().isoformat()
            }).eq('id', pos['id']).execute()
            
            # Close any associated SELL recommendations
            try:
                supabase.table("recommendations").update({
                    'status': 'CLOSED',
                    'exit_price': price,
                    'exit_date': datetime.utcnow().isoformat(),
                    'sell_price': price
                }).eq('ticker', symbol).eq('user_id', supabase_user_id).eq('status', 'OPEN').eq('action', 'SELL').execute()
            except Exception as rec_err:
                print(f"Warning: Failed to close recommendations: {rec_err}")
        else:
            supabase.table("portfolio_positions").update({
                'quantity': new_qty,
                'realized_pnl': total_realized,
                'updated_at': datetime.utcnow().isoformat()
            }).eq('id', pos['id']).execute()
        
        return {
            'success': True,
            'trade_id': trade_res.data[0]['id'] if trade_res.data else None,
            'symbol': symbol,
            'quantity': quantity,
            'price': price,
            'notional': notional,
            'realized_pnl': realized_pnl,
            'new_cash_balance': new_cash,
            'position_closed': position_closed,
            'trade_type': 'BUY_TO_COVER'
        }
        
    except Exception as e:
        print(f"Error executing buy to cover: {e}")
        traceback.print_exc()
        return JSONResponse(status_code=500, content={"error": str(e)})


@app.get("/api/portfolio/cash")
def get_portfolio_cash(request: Request, user_id: str = Query(...), market: str = Query(default='US')):
    """Get available cash for a specific market portfolio."""
    try:
        # Get Supabase user ID
        mapping_res = supabase.table("clerk_user_mapping").select("supabase_user_id").eq("clerk_user_id", user_id).execute()
        if not mapping_res.data:
            return JSONResponse(status_code=404, content={"error": "User not found"})
        
        supabase_user_id = mapping_res.data[0]['supabase_user_id']
        
        # Get or create portfolio
        portfolio_result = supabase.rpc('create_or_get_portfolio', {
            'p_user_id': supabase_user_id,
            'p_market': market
        }).execute()
        
        if not portfolio_result.data:
            return JSONResponse(status_code=500, content={"error": "Failed to get/create portfolio"})
        
        portfolio = portfolio_result.data
        
        return {
            'portfolio_id': portfolio['id'],
            'market': portfolio['market'],
            'base_currency': portfolio['base_currency'],
            'cash_balance': float(portfolio['cash_balance']),
            'initial_capital': float(portfolio['initial_capital'])
        }
        
    except Exception as e:
        print(f"Error getting portfolio cash: {e}")
        traceback.print_exc()
        return JSONResponse(status_code=500, content={"error": str(e)})


@app.get("/api/portfolio/ticker/{ticker}")
def get_ticker_portfolio_info(ticker: str, user_id: str = Query(...)):
    """
    Get portfolio information for a specific ticker including:
    - Current position (shares held, avg cost)
    - Trading history (all buys/sells)
    - Realized and unrealized P&L
    """
    try:
        # Get Supabase user ID
        mapping_res = supabase.table("clerk_user_mapping").select("supabase_user_id").eq("clerk_user_id", user_id).execute()
        if not mapping_res.data:
            return JSONResponse(status_code=404, content={"error": "User not found"})
        
        supabase_user_id = mapping_res.data[0]['supabase_user_id']
        
        # Get all portfolios for this user
        portfolios_res = supabase.table("portfolios").select("id, market, base_currency").eq("user_id", supabase_user_id).execute()
        portfolios = portfolios_res.data if portfolios_res.data else []
        
        if not portfolios:
            return {
                'ticker': ticker,
                'position': None,
                'trades': [],
                'realized_pnl': 0,
                'unrealized_pnl': 0,
                'total_shares': 0
            }
        
        portfolio_ids = [p['id'] for p in portfolios]
        
        # Get current position for this ticker
        positions_res = supabase.table("portfolio_positions").select("*").in_("portfolio_id", portfolio_ids).eq("symbol", ticker).execute()
        positions = positions_res.data if positions_res.data else []
        
        # Calculate totals across all portfolios (handles both long and short positions)
        total_shares = 0
        total_realized_pnl = 0
        total_cost_basis = 0
        avg_cost = 0
        
        for pos in positions:
            qty = float(pos.get('quantity', 0))
            if qty != 0:  # Include both positive (long) and negative (short) positions
                total_shares += qty
                total_cost_basis += abs(qty) * float(pos.get('avg_cost', 0))
                total_realized_pnl += float(pos.get('realized_pnl', 0))
        
        if total_shares != 0:
            avg_cost = total_cost_basis / abs(total_shares)
        
        # Get current price for unrealized P&L calculation
        current_price = None
        unrealized_pnl = 0
        try:
            current_price = get_current_price(ticker)
            if current_price and total_shares != 0:
                if total_shares > 0:
                    # Long position: profit when price goes up
                    unrealized_pnl = (current_price - avg_cost) * total_shares
                else:
                    # Short position: profit when price goes down
                    unrealized_pnl = (avg_cost - current_price) * abs(total_shares)
        except:
            pass
        
        # Get all trades for this ticker
        trades_res = supabase.table("portfolio_trades").select("*").in_("portfolio_id", portfolio_ids).eq("symbol", ticker).order("executed_at", desc=True).execute()
        trades = trades_res.data if trades_res.data else []
        
        # Format trades
        formatted_trades = []
        for trade in trades:
            formatted_trades.append({
                'id': trade['id'],
                'side': trade['side'],
                'quantity': float(trade['quantity']),
                'price': float(trade['price']),
                'notional': float(trade['notional']),
                'executed_at': trade['executed_at'],
                'realized_pnl': float(trade.get('realized_pnl', 0)) if trade.get('realized_pnl') else None,
                'price_source': trade.get('price_source')
            })
        
        return {
            'ticker': ticker,
            'position': {
                'total_shares': total_shares,
                'avg_cost': avg_cost,
                'current_price': current_price,
                'realized_pnl': total_realized_pnl,
                'unrealized_pnl': unrealized_pnl
            } if total_shares != 0 or total_realized_pnl != 0 else None,
            'trades': formatted_trades,
            'realized_pnl': total_realized_pnl,
            'unrealized_pnl': unrealized_pnl,
            'total_shares': total_shares
        }
        
    except Exception as e:
        print(f"Error getting ticker portfolio info: {e}")
        traceback.print_exc()
        return JSONResponse(status_code=500, content={"error": str(e)})


@app.post("/admin/portfolio/backfill")
def admin_backfill_portfolios():
    """
    Admin endpoint to run the portfolio backfill for existing recommendations.
    Creates 1-unit trades for all existing OPEN recommendations.
    """
    try:
        result = supabase.rpc('backfill_portfolios_from_recommendations', {}).execute()
        return {"status": "success", "result": result.data}
    except Exception as e:
        print(f"Error running backfill: {e}")
        traceback.print_exc()
        return JSONResponse(status_code=500, content={"error": str(e)})


@app.post("/admin/portfolio/create-snapshots")
def admin_create_portfolio_snapshots():
    """
    Admin endpoint to manually create daily snapshots for all portfolios.
    """
    try:
        result = supabase.rpc('create_daily_snapshots', {}).execute()
        return {"status": "success", "result": result.data}
    except Exception as e:
        print(f"Error creating snapshots: {e}")
        traceback.print_exc()
        return JSONResponse(status_code=500, content={"error": str(e)})


# ============================================================================
# EXISTING ADMIN ENDPOINTS
# ============================================================================

@app.post("/admin/update-prices")
def admin_update_prices():
    """
    Admin endpoint to manually trigger price updates for all recommendations.
    """
    try:
        result = update_all_current_prices()
        return {"status": "success", **result}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error updating prices: {str(e)}")


@app.post("/admin/update-cumulative-returns")
def admin_update_cumulative_returns():
    """
    Admin endpoint to manually trigger cumulative portfolio return updates for all users.
    """
    try:
        result = update_all_users_cumulative_returns()
        return {"status": "success", **result}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error updating cumulative returns: {str(e)}")


# Schedule daily price update at 10:00 AM GMT
scheduler.add_job(
    func=update_all_current_prices,
    trigger=CronTrigger(hour=10, minute=0, timezone='UTC'),
    id='daily_price_update',
    name='Update all recommendation current prices',
    replace_existing=True
)

# Schedule daily cumulative portfolio return update at 10:00 AM GMT
scheduler.add_job(
    func=update_all_users_cumulative_returns,
    trigger=CronTrigger(hour=10, minute=0, timezone='UTC'),
    id='daily_cumulative_return_update',
    name='Update all users cumulative portfolio returns',
    replace_existing=True
)

print("Scheduled daily price update at 10:00 AM GMT")
print("Scheduled daily cumulative portfolio return update at 10:00 AM GMT")

# Command Center briefs for org admins (app/briefs.py): daily at 08:00 IST, weekly on
# Mondays at 08:00 IST. misfire_grace_time lets a run that was late by under an hour
# still happen; catch_up covers a machine that was down at 08:00 entirely.
from . import briefs as _briefs

scheduler.add_job(
    func=_briefs.run_daily,
    trigger=CronTrigger(hour=_briefs.SLOT_HOUR, minute=0, timezone=_briefs.IST),
    id='cc_daily_brief',
    name='Command Center daily brief',
    replace_existing=True,
    misfire_grace_time=3600,
    coalesce=True,
)
scheduler.add_job(
    func=_briefs.run_weekly,
    trigger=CronTrigger(day_of_week='mon', hour=_briefs.SLOT_HOUR, minute=0, timezone=_briefs.IST),
    id='cc_weekly_brief',
    name='Command Center weekly brief',
    replace_existing=True,
    misfire_grace_time=3600,
    coalesce=True,
)
_briefs.catch_up()
print("Scheduled Command Center briefs: daily 08:00 IST, weekly Mon 08:00 IST")

# Forecast (app/forecast/watch.py): refresh results dates each morning, and through the
# day look for newly filed results so sealed forecasts are scored without anyone asking.
from .forecast import watch as _forecast_watch

scheduler.add_job(
    func=_forecast_watch.daily,
    trigger=CronTrigger(hour=7, minute=0, timezone=_briefs.IST),
    id='forecast_dates', name='Refresh results dates', replace_existing=True, misfire_grace_time=3600, coalesce=True,
)
scheduler.add_job(
    func=_forecast_watch.check,
    trigger=CronTrigger(hour='12-23', minute='0,30', timezone=_briefs.IST),
    id='forecast_check', name='Score forecasts when results are filed', replace_existing=True, misfire_grace_time=900, coalesce=True,
)
_forecast_watch.catch_up()

# Newsflow (app/newsflow): news for every covered stock from free sources, every two
# minutes from 08:00 to 22:00 IST and every fifteen overnight (the job itself decides,
# so the trigger stays simple). Needs a service-role key; NEWSFLOW_ENABLED=0 turns it off
# -- e.g. on a local backend pointed at the production database, so two machines are not
# fetching the same news.
import os as _os
from datetime import timedelta as _timedelta, timezone as _timezone
from apscheduler.triggers.interval import IntervalTrigger as _IntervalTrigger
from .newsflow import pipeline as _newsflow

if not _newsflow.configured():
    print("[newsflow] no NEWSFLOW_SERVICE_KEY, BRIEF_SERVICE_KEY or SUMMARY_CACHE_KEY: Newsflow is off")
elif _os.getenv("NEWSFLOW_ENABLED", "1").strip() == "0":
    print("[newsflow] NEWSFLOW_ENABLED=0: Newsflow is off")
else:
    scheduler.add_job(
        func=_newsflow.tick,
        trigger=_IntervalTrigger(minutes=2, timezone='UTC'),
        next_run_time=datetime.now(_timezone.utc) + _timedelta(seconds=20),
        id='newsflow', name='Newsflow: fetch news for covered stocks', replace_existing=True,
        max_instances=1, coalesce=True, misfire_grace_time=60,
    )
    print("Scheduled Newsflow every 2 minutes")


# ---------------------------------------------------------------------------
# Thinking Board connectors (Command Center). Authenticated with the caller's Supabase
# access token -- unlike the routes above -- because each pull spends Drishti credits
# or scrapes Screener. Sync def on purpose: the sources are blocking httpx / yfinance,
# and FastAPI runs sync routes on its threadpool.
# ---------------------------------------------------------------------------
from .auth import require_supabase_user, enforce_rate_limit
from .research_sources import get_source as _board_get_source, NoSourceData, CONNECTORS as _BOARD_CONNECTORS


@app.get("/api/board/sources/{connector}")
def board_source(
    connector: str,
    ticker: str = Query(..., min_length=1, max_length=40),
    quarter: str | None = Query(None, pattern=r"^q[1-4]_\d{2}$"),
    user_id: str = Depends(require_supabase_user),
):
    if connector not in _BOARD_CONNECTORS:
        raise HTTPException(status_code=404, detail=f"Unknown connector '{connector}'.")
    enforce_rate_limit(user_id)
    try:
        return _board_get_source(connector, ticker, quarter)
    except NoSourceData as e:
        raise HTTPException(status_code=404, detail=str(e))


# ---------------------------------------------------------------------------
# Command Center: AI bullet summary of an entry's key takeaways. Same auth as the board
# connectors (each miss is an OpenAI call); visibility is checked under the caller's own
# RLS inside summarize_entry, and results are cached per entry in cc_event_summaries.
# ---------------------------------------------------------------------------
from uuid import UUID as _UUID
from .takeaway_summary import summarize_entry as _summarize_entry, SummaryUnavailable


@app.get("/api/command-center/events/{event_id}/summary")
def cc_event_summary(event_id: _UUID, request: Request, user_id: str = Depends(require_supabase_user)):
    enforce_rate_limit(user_id)
    token = (request.headers.get("authorization") or "").partition(" ")[2]
    try:
        return _summarize_entry(str(event_id), token)
    except SummaryUnavailable as e:
        raise HTTPException(status_code=503, detail=str(e))


# ---------------------------------------------------------------------------
# Command Center briefs: an org admin can (re)make their org's brief for the current
# slot -- the first one after setup, or one that failed. Runs in the background; the
# frontend polls cc_briefs. Rate limited hard: each run is an LLM call plus TTS.
# ---------------------------------------------------------------------------
import threading as _threading
from pydantic import BaseModel as _BaseModel


class _BriefRequest(_BaseModel):
    kind: str = "daily"


@app.post("/api/command-center/briefs/generate", status_code=202)
def cc_generate_brief(body: _BriefRequest, user_id: str = Depends(require_supabase_user)):
    if body.kind not in ("daily", "weekly"):
        raise HTTPException(status_code=400, detail="kind must be 'daily' or 'weekly'.")
    if not _briefs.SERVICE_KEY:
        raise HTTPException(status_code=503, detail="Briefs are not configured on the server.")
    enforce_rate_limit(f"brief:{user_id}", limit=3, window=600)
    org_id = _briefs.admin_org_of(user_id)
    if not org_id:
        raise HTTPException(status_code=403, detail="Only organization admins can generate briefs.")
    _threading.Thread(
        target=lambda: print(f"[briefs] manual {body.kind}: {_briefs.run(body.kind, org_id=org_id, force=True)}"),
        name="brief-manual", daemon=True,
    ).start()
    return {"status": "started", "kind": body.kind, "brief_date": _briefs.slot_end(body.kind).date().isoformat()}


# ---------------------------------------------------------------------------
# Command Center Forensics: run the forensic screening engine (app/forensics) for one
# covered stock. Writes cc_forensic_reports with the caller's own token, so RLS limits
# it to coverage they can see. Rate limited: each run scrapes Screener, spends Drishti
# credits and makes an LLM call.
# ---------------------------------------------------------------------------
from .forensics import api as _forensics


class _ForensicsRequest(_BaseModel):
    coverage_id: _UUID


@app.post("/api/command-center/forensics/run", status_code=202)
def cc_run_forensics(body: _ForensicsRequest, request: Request, user_id: str = Depends(require_supabase_user)):
    enforce_rate_limit(f"forensics:{user_id}", limit=6, window=600)
    token = (request.headers.get("authorization") or "").partition(" ")[2]
    return _forensics.start(str(body.coverage_id), token, user_id)


# ---------------------------------------------------------------------------
# A listed company's sector and industry (app/stock_profile.py): lets Forensics add any
# searched stock to coverage with its sector filled in. Scrapes, so it is rate limited.
# ---------------------------------------------------------------------------
from . import stock_profile as _stock_profile


from . import stock_search as _stock_search


@app.get("/api/stocks/search")
def stocks_search(q: str = Query(..., min_length=1, max_length=80), user_id: str = Depends(require_supabase_user)):
    """Real listings only, from a name, ticker, BSE code or misspelling (app/stock_search.py)."""
    enforce_rate_limit(f"stock-search:{user_id}", limit=90, window=60)
    return _stock_search.search(q)


@app.get("/api/command-center/stock-profile")
def cc_stock_profile(symbol: str = Query(..., min_length=1, max_length=40), name: str = Query("", max_length=160),
                     user_id: str = Depends(require_supabase_user)):
    enforce_rate_limit(f"profile:{user_id}", limit=30, window=60)
    return _stock_profile.profile(symbol, name)


# ---------------------------------------------------------------------------
# Voice assistant fallback (app/voice.py): maps a spoken command the browser's fast path
# could not place to one structured action. Returns the action only -- the browser runs
# it as the signed-in user, and confirms any write on screen first. Authenticated and
# rate limited because each call is an OpenRouter request.
# ---------------------------------------------------------------------------
from . import voice as _voice


@app.post("/api/voice/interpret")
def voice_interpret(body: _voice.VoiceRequest, user_id: str = Depends(require_supabase_user)):
    # The always-on mic sends most phrases here and lets the model ignore conversation,
    # so the limit allows steady talking (each call is a fraction of a cent).
    enforce_rate_limit(f"voice:{user_id}", limit=60, window=60,
                       detail="Too many voice commands in a minute. Give it a moment.")
    try:
        return _voice.interpret(body)
    except _voice.VoiceUnavailable as e:
        raise HTTPException(status_code=503, detail=str(e))


# The voice agent (app/voice_agent.py): plans the next few UI actions on a snapshot of the
# page; the browser performs them with a ghost cursor as the signed-in user. A multi-step
# command is one call per screen, hence its own, larger limit.
from . import voice_agent as _voice_agent
from . import voice_tts as _voice_tts
from pydantic import Field as _voice_tts_field


@app.post("/api/voice/agent/step")
def voice_agent_step(body: _voice_agent.AgentRequest, user_id: str = Depends(require_supabase_user)):
    enforce_rate_limit(f"voice-agent:{user_id}", limit=120, window=60,
                       detail="Too many voice steps in a minute. Give it a moment.")
    try:
        return _voice_agent.step(body)
    except _voice_agent.AgentUnavailable as e:
        raise HTTPException(status_code=503, detail=str(e))


@app.post("/api/voice/agent/triage")
def voice_agent_triage(body: _voice_agent.TriageRequest, user_id: str = Depends(require_supabase_user)):
    enforce_rate_limit(f"voice-triage:{user_id}", limit=60, window=60,
                       detail="Too many voice commands in a minute. Give it a moment.")
    try:
        return _voice_agent.triage(body)
    except _voice_agent.AgentUnavailable as e:
        raise HTTPException(status_code=503, detail=str(e))


class _SpeakRequest(_BaseModel):
    text: str = _voice_tts_field(..., min_length=1, max_length=400)


@app.post("/api/voice/speak")
def voice_speak(body: _SpeakRequest, user_id: str = Depends(require_supabase_user)):
    enforce_rate_limit(f"voice-tts:{user_id}", limit=60, window=60,
                       detail="Too many spoken replies in a minute.")
    try:
        wav = _voice_tts.speak(body.text)
    except _voice_tts.TtsUnavailable as e:
        print(f"[voice-tts] {e}")
        raise HTTPException(status_code=503, detail="Speech is unavailable right now.")
    return Response(content=wav, media_type="audio/wav", headers={"Cache-Control": "private, max-age=86400"})


# ---------------------------------------------------------------------------
# Learn: an industry anatomy + cost teardown map for any listed company
# (app/learn). The run is rate limited: each one reads Screener, makes an LLM call
# and pulls ~10 price histories. Maps are shared by every signed-in user.
# ---------------------------------------------------------------------------
from .learn import api as _learn


class _LearnRequest(_BaseModel):
    query: str
    force: bool = False


@app.post("/api/learn/run", status_code=202)
def learn_run(body: _LearnRequest, request: Request, user_id: str = Depends(require_supabase_user)):
    if not body.query.strip():
        raise HTTPException(status_code=400, detail="Type a company name or ticker.")
    if body.force:
        enforce_rate_limit(f"learn:{user_id}", limit=10, window=600)
    token = (request.headers.get("authorization") or "").partition(" ")[2]
    return _learn.start(body.query, token, user_id, force=body.force)


@app.get("/api/learn/map/{symbol}")
def learn_map(symbol: str, request: Request, user_id: str = Depends(require_supabase_user)):
    token = (request.headers.get("authorization") or "").partition(" ")[2]
    return _learn.get(symbol.strip().upper()[:24], token)


# Open to anyone: stored maps only, so a visitor can never start a paid build.
@app.get("/api/learn/public")
def learn_public_index(request: Request, response: Response):
    enforce_rate_limit(f"learn-public:{_caller_ip(request)}", limit=60, window=60, detail="Too many requests. Give it a minute.")
    response.headers["Cache-Control"] = "public, max-age=300"
    return _learn.public_index()


@app.get("/api/learn/public/{symbol}")
def learn_public_map(symbol: str, request: Request, response: Response):
    enforce_rate_limit(f"learn-public:{_caller_ip(request)}", limit=60, window=60, detail="Too many requests. Give it a minute.")
    response.headers["Cache-Control"] = "public, max-age=300"
    return _learn.public_map(symbol.strip().upper()[:24])


# ---------------------------------------------------------------------------
# Forecast (app/forecast): management's promises checked against what happened, a
# promise score, and a sealed next-quarter forecast. A new stock costs AI credit, so
# scans are capped per user per day. The public routes answer 404 until FORECAST_PUBLIC
# is set, and return a teaser built on the server.
# ---------------------------------------------------------------------------
from .forecast import api as _forecast


class _ForecastRequest(_BaseModel):
    query: str
    force: bool = False


def _caller_ip(request: Request) -> str:
    return request.headers.get("fly-client-ip") or (request.client.host if request.client else "unknown")


@app.post("/api/forecast/run", status_code=202)
def forecast_run(body: _ForecastRequest, user_id: str = Depends(require_supabase_user)):
    if not body.query.strip():
        raise HTTPException(status_code=400, detail="Type a company name or ticker.")
    return _forecast.start(body.query, user_id, force=body.force)


@app.get("/api/forecast/report/{symbol}")
def forecast_report(symbol: str, user_id: str = Depends(require_supabase_user)):
    return _forecast.get(symbol.strip().upper()[:24])


@app.get("/api/forecast/public/{symbol}")
def forecast_public(symbol: str, request: Request):
    enforce_rate_limit(f"forecast-public:{_caller_ip(request)}", limit=30, window=60, detail="Too many requests. Give it a minute.")
    return _forecast.teaser(symbol.strip().upper()[:24])


@app.get("/api/forecast/record")
def forecast_record(request: Request):
    enforce_rate_limit(f"forecast-public:{_caller_ip(request)}", limit=30, window=60, detail="Too many requests. Give it a minute.")
    return _forecast.public_record()
